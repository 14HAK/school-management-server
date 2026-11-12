import Notification from "./notification.model.js";
import NotificationDelivery from "../notification-delivery/notificationDelivery.model.js";
import NotificationTemplate from "../notification-template/notificationTemplate.model.js";
import User from "../user/user.model.js";
import Student from "../student/student.model.js";
import Teacher from "../teacher/teacher.model.js";
import Staff from "../staff/staff.model.js";
import Guardian from "../guardian/guardian.model.js";
import StudentEnrollment from "../student-enrollment/studentEnrollment.model.js";
import ApiError from "../../shared/ApiError.js";
import { withTransaction } from "../../shared/withTransaction.js";
import { emailAdapter, smsAdapter, pushAdapter } from "../../utils/notificationChannels.util.js";
import { getActiveAcademicYear } from "../academic-year/academicYear.service.js";

const escapeRegex = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** {{token}} substitution — dependency-free; unknown tokens are left visible so a typo is noticed, not swallowed. */
export const renderText = (text, tokens = {}) =>
  text.replace(/{{\s*(\w+)\s*}}/g, (_, key) => (tokens[key] !== undefined ? String(tokens[key]) : `{{${key}}}`));

/** Replaces the named tokens with a mask — used so one-time codes are sent but never stored in plaintext. */
export const maskTokens = (tokens = {}, names = []) =>
  Object.fromEntries(Object.entries(tokens).map(([k, v]) => [k, names.includes(k) ? "••••••" : v]));

/* ------------------------------------------------------------------ */
/* Audience resolution                                                 */
/* ------------------------------------------------------------------ */

/** Returns [{ userId, email, phone }] for the given audience spec. */
export const resolveAudience = async (audience) => {
  const contact = (userId, email, phone) => ({ userId, email, phone: phone || null });

  if (audience.type === "CUSTOM") {
    const users = await User.find({ _id: { $in: audience.userIds }, isDeleted: false, accountStatus: { $ne: "BLOCKED" } });
    return users.map((u) => contact(u._id, u.email, null));
  }

  if (audience.type === "ADMINS") {
    // profileType: null = Admin/Super Admin/Principal/etc. — accounts with no domain profile
    // (the convention documented on User.profileType).
    const users = await User.find({ profileType: null, isDeleted: false, accountStatus: "ACTIVE" });
    return users.map((u) => contact(u._id, u.email, null));
  }

  const Model = { STUDENTS: Student, TEACHERS: Teacher, STAFF: Staff, GUARDIANS: Guardian }[audience.type];
  if (!Model) throw ApiError.badRequest(`Unknown audience type: ${audience.type}`);

  const profileFilter = { status: "ACTIVE", isDeleted: false };

  // Optional narrowing for STUDENTS by class/section (used by Exam Result / Attendance Alert).
  if (audience.type === "STUDENTS" && (audience.classId || audience.sectionId)) {
    const academicYear = await getActiveAcademicYear();
    const enrollmentFilter = { status: "ACTIVE" };
    if (academicYear) enrollmentFilter.academicYearId = academicYear._id;
    if (audience.classId) enrollmentFilter.classId = audience.classId;
    if (audience.sectionId) enrollmentFilter.sectionId = audience.sectionId;
    const enrollments = await StudentEnrollment.find(enrollmentFilter).select("studentId");
    profileFilter._id = { $in: enrollments.map((e) => e.studentId) };
  }

  const profiles = await Model.find(profileFilter).select("userId contactInfo.phone");
  const userIds = profiles.map((p) => p.userId).filter(Boolean);
  const users = await User.find({ _id: { $in: userIds }, isDeleted: false, accountStatus: { $ne: "BLOCKED" } });
  const phoneByUser = new Map(profiles.map((p) => [String(p.userId), p.contactInfo?.phone]));

  return users.map((u) => contact(u._id, u.email, phoneByUser.get(String(u._id))));
};

/* ------------------------------------------------------------------ */
/* Send engine                                                         */
/* ------------------------------------------------------------------ */

/**
 * Creates the Notification + one NotificationDelivery per (recipient, channel) in a single
 * transaction, then pushes each non-IN_APP row through its channel adapter. The external sends
 * run AFTER the commit: a slow or failing email must never roll back the notification or its
 * other channels' rows (and an external call isn't something a DB transaction could undo anyway).
 *
 * `redactTokens` — names of tokens (e.g. "otp") that go out in the real message but are masked
 * in the STORED text, so one-time codes never sit in the database in plaintext.
 */
export const sendNotification = async (
  { title, message, type, priority, channels, audience, templateId, isSystemGenerated },
  createdBy,
  tokens = {},
  { redactTokens = [] } = {}
) => {
  const outboundTitle = renderText(title, tokens);
  const outboundMessage = renderText(message, tokens);
  const storedTokens = maskTokens(tokens, redactTokens);
  const storedTitle = renderText(title, storedTokens);
  const storedMessage = renderText(message, storedTokens);

  const recipients = await resolveAudience(audience);
  if (recipients.length === 0) throw ApiError.badRequest("No recipients match this audience — nothing was sent.");

  const { notification, deliveries } = await withTransaction(async (session) => {
    const [created] = await Notification.create(
      [
        {
          title: storedTitle,
          message: storedMessage,
          type: type || "GENERAL",
          priority: priority || "NORMAL",
          channels,
          templateId: templateId || null,
          audience,
          recipientCount: recipients.length,
          status: "SENT",
          isSystemGenerated: !!isSystemGenerated,
          createdBy: createdBy || null,
          sentAt: new Date(),
        },
      ],
      { session }
    );

    const rows = [];
    for (const r of recipients) {
      for (const channel of channels) {
        rows.push({
          notificationId: created._id,
          userId: r.userId,
          channel,
          status: channel === "IN_APP" ? "SENT" : "PENDING",
          sentAt: channel === "IN_APP" ? new Date() : null,
        });
      }
    }
    const createdDeliveries = await NotificationDelivery.insertMany(rows, { session });
    return { notification: created, deliveries: createdDeliveries };
  });

  const contactByUser = new Map(recipients.map((r) => [String(r.userId), r]));
  await Promise.all(
    deliveries
      .filter((d) => d.channel !== "IN_APP")
      .map(async (d) => {
        const to = contactByUser.get(String(d.userId));
        try {
          let result;
          if (d.channel === "EMAIL") {
            result = await emailAdapter({ to: to.email, subject: outboundTitle, body: outboundMessage });
          } else if (d.channel === "SMS") {
            if (!to.phone) throw new Error("No phone number on file.");
            result = await smsAdapter({ to: to.phone, body: outboundMessage });
          } else {
            result = await pushAdapter({ to: String(d.userId), title: outboundTitle, body: outboundMessage });
          }
          d.status = result.success ? "SENT" : "FAILED";
          d.sentAt = result.success ? new Date() : null;
          if (!result.success) d.errorMessage = "Delivery failed.";
        } catch (err) {
          d.status = "FAILED";
          d.errorMessage = err.message;
        }
        await d.save();
      })
  );

  return notification;
};

/** Saves without sending — "Create Notification … Select Audience" can stop here for later review. */
export const createDraft = async (payload, userId) => {
  const recipients = await resolveAudience(payload.audience);
  return Notification.create({ ...payload, recipientCount: recipients.length, status: "DRAFT", createdBy: userId });
};

export const sendDraft = async (id, sentBy) => {
  const draft = await Notification.findOne({ _id: id, status: "DRAFT" });
  if (!draft) throw ApiError.notFound("Draft notification not found.");
  // Run through the same send engine so there is exactly one code path that creates delivery rows;
  // the draft shell is replaced by the real SENT notification.
  const sent = await sendNotification(draft.toObject(), sentBy);
  await Notification.deleteOne({ _id: id });
  return sent;
};

/** Create + send from a saved template in one step. */
export const sendFromTemplate = async (templateId, { audience, tokens, priority }, createdBy) => {
  const template = await NotificationTemplate.findOne({ _id: templateId, isDeleted: false, status: "ACTIVE" });
  if (!template) throw ApiError.notFound("Template not found or inactive.");
  return sendNotification(
    { title: template.title, message: template.message, type: template.type, priority, channels: template.defaultChannels, audience, templateId: template._id },
    createdBy,
    tokens
  );
};

/* ------------------------------------------------------------------ */
/* Read                                                                */
/* ------------------------------------------------------------------ */

export const listNotifications = async ({ page, limit, type, status, search }) => {
  const filter = {};
  if (type) filter.type = type;
  if (status) filter.status = status;
  if (search) filter.title = new RegExp(escapeRegex(search), "i");

  const [data, total] = await Promise.all([
    Notification.find(filter).sort("-createdAt").skip((page - 1) * limit).limit(limit),
    Notification.countDocuments(filter),
  ]);
  return { data, pagination: { page, limit, total, pages: Math.ceil(total / limit) } };
};

export const getNotificationById = async (id) => {
  const notification = await Notification.findById(id);
  if (!notification) throw ApiError.notFound("Notification not found.");

  const [breakdown, readCount] = await Promise.all([
    NotificationDelivery.aggregate([
      { $match: { notificationId: notification._id } },
      { $group: { _id: { channel: "$channel", status: "$status" }, count: { $sum: 1 } } },
    ]),
    NotificationDelivery.countDocuments({ notificationId: notification._id, readAt: { $ne: null } }),
  ]);

  return {
    ...notification.toObject(),
    deliveryBreakdown: breakdown.map((b) => ({ channel: b._id.channel, status: b._id.status, count: b.count })),
    readCount,
  };
};

/* ------------------------------------------------------------------ */
/* My notifications (every logged-in user)                             */
/* ------------------------------------------------------------------ */

export const listMyNotifications = async (userId, { page, limit, unreadOnly }) => {
  const filter = { userId, channel: "IN_APP" }; // the bell only ever shows IN_APP rows
  if (unreadOnly) filter.readAt = null;

  const [data, total, unreadCount] = await Promise.all([
    NotificationDelivery.find(filter)
      .populate("notificationId", "title message type priority createdAt")
      .sort("-createdAt")
      .skip((page - 1) * limit)
      .limit(limit),
    NotificationDelivery.countDocuments(filter),
    NotificationDelivery.countDocuments({ userId, channel: "IN_APP", readAt: null }),
  ]);

  return { data, pagination: { page, limit, total, pages: Math.ceil(total / limit) }, unreadCount };
};

/** Idempotent: marking an already-read item is a harmless no-op, not an error. */
export const markAsRead = async (deliveryId, userId) => {
  const updated = await NotificationDelivery.findOneAndUpdate(
    { _id: deliveryId, userId, readAt: null },
    { $set: { readAt: new Date() } },
    { new: true }
  );
  if (updated) return updated;

  const existing = await NotificationDelivery.findOne({ _id: deliveryId, userId });
  if (!existing) throw ApiError.notFound("Notification not found.");
  return existing;
};

export const markAllAsRead = async (userId) => {
  const result = await NotificationDelivery.updateMany({ userId, channel: "IN_APP", readAt: null }, { $set: { readAt: new Date() } });
  return { updated: result.modifiedCount };
};
