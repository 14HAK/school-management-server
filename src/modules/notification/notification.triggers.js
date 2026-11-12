import logger from "../../config/logger.js";
import NotificationTemplate from "../notification-template/notificationTemplate.model.js";
import { sendNotification } from "./notification.service.js";

/**
 * The 11 automatic triggers from the flow doc (§13): Admission, Fee Due, Fee Payment, Exam
 * Schedule, Exam Result, Attendance Alert, Book Due Reminder, Transport Update, Hostel
 * Allocation, Password Reset, Account Verification.
 *
 * Two rules every trigger follows:
 *  1. NEVER throw. A failed notification must not break (or roll back) the business action that
 *     fired it — a fee payment is not undone because an email couldn't be queued. Failures are
 *     logged and swallowed here.
 *  2. Call AFTER the triggering action's own transaction has committed, never inside it.
 *
 * If an admin has created an ACTIVE template of the matching type, its wording/channels are used;
 * otherwise the built-in default below applies, so automatic notifications work out of the box.
 */

const DEFAULTS = {
  ADMISSION: {
    title: "Welcome — admission confirmed",
    message: "Dear {{studentName}}, your admission is confirmed. Your student ID is {{studentId}}.",
    channels: ["IN_APP", "EMAIL"],
    priority: "NORMAL",
  },
  FEE_DUE: {
    title: "Fee due reminder",
    message: "Dear {{studentName}}, a fee of {{amount}} is due on {{dueDate}}.",
    channels: ["IN_APP", "EMAIL", "SMS"],
    priority: "HIGH",
  },
  FEE_PAYMENT: {
    title: "Payment received",
    message: "Dear {{studentName}}, we received your payment of {{amount}}. Receipt: {{receiptNumber}}.",
    channels: ["IN_APP", "EMAIL"],
    priority: "NORMAL",
  },
  EXAM_SCHEDULE: {
    title: "Exam schedule published",
    message: "The schedule for {{examName}} has been published. Please check your routine.",
    channels: ["IN_APP"],
    priority: "HIGH",
  },
  EXAM_RESULT: {
    title: "Results published",
    message: "The results for {{examName}} are now available.",
    channels: ["IN_APP", "EMAIL"],
    priority: "HIGH",
  },
  ATTENDANCE_ALERT: {
    title: "Attendance alert",
    message: "Dear {{studentName}}, you were marked absent on {{date}}.",
    channels: ["IN_APP", "SMS"],
    priority: "HIGH",
  },
  BOOK_DUE_REMINDER: {
    title: "Library book due",
    message: "Dear {{borrowerName}}, \"{{bookTitle}}\" is due on {{dueDate}}.",
    channels: ["IN_APP", "EMAIL"],
    priority: "NORMAL",
  },
  TRANSPORT_UPDATE: {
    title: "Transport update",
    message: "Dear {{studentName}}, transport update: {{update}}",
    channels: ["IN_APP", "SMS"],
    priority: "HIGH",
  },
  HOSTEL_ALLOCATION: {
    title: "Hostel allocation confirmed",
    message: "Dear {{studentName}}, you have been allocated {{hostelName}}, room {{roomNumber}}, bed {{bedNumber}}.",
    channels: ["IN_APP", "EMAIL"],
    priority: "NORMAL",
  },
  // The two below carry one-time codes: EMAIL only (the person isn't logged in yet, so IN_APP is
  // useless), and `otp` is redacted in the stored notification so codes never sit in the DB.
  PASSWORD_RESET: {
    title: "Password reset code",
    message: "Your password reset code is {{otp}}. It expires shortly. If you didn't request this, ignore this message.",
    channels: ["EMAIL"],
    priority: "URGENT",
  },
  ACCOUNT_VERIFICATION: {
    title: "Verify your account",
    message: "Your verification code is {{otp}}. It expires shortly.",
    channels: ["EMAIL"],
    priority: "URGENT",
  },
};

const OTP_TYPES = new Set(["PASSWORD_RESET", "ACCOUNT_VERIFICATION"]);

const fire = async (type, userIds, tokens) => {
  try {
    const recipients = (userIds || []).filter(Boolean);
    if (recipients.length === 0) return null;

    const def = DEFAULTS[type];
    const isOtp = OTP_TYPES.has(type);
    let spec = { title: def.title, message: def.message, channels: def.channels, templateId: null };

    const template = await NotificationTemplate.findOne({ type, status: "ACTIVE", isDeleted: false }).sort("createdAt");
    // Safety: an OTP notification whose template lost the {{otp}} token would send a useless
    // message, so fall back to the built-in default rather than trust the edited template.
    if (template && (!isOtp || template.message.includes("{{otp}}"))) {
      spec = {
        title: template.title,
        message: template.message,
        channels: isOtp ? def.channels : template.defaultChannels,
        templateId: template._id,
      };
    }

    return await sendNotification(
      { title: spec.title, message: spec.message, type, priority: def.priority, channels: spec.channels, audience: { type: "CUSTOM", userIds: recipients }, templateId: spec.templateId, isSystemGenerated: true },
      null,
      tokens,
      { redactTokens: isOtp ? ["otp"] : [] }
    );
  } catch (err) {
    logger.error(`Notification trigger ${type} failed (business action unaffected): ${err.message}`);
    return null;
  }
};

export const notifyAdmission = (userId, tokens) => fire("ADMISSION", [userId], tokens);
export const notifyFeeDue = (userId, tokens) => fire("FEE_DUE", [userId], tokens);
export const notifyFeePayment = (userId, tokens) => fire("FEE_PAYMENT", [userId], tokens);
export const notifyExamSchedule = (userIds, tokens) => fire("EXAM_SCHEDULE", userIds, tokens);
export const notifyExamResult = (userIds, tokens) => fire("EXAM_RESULT", userIds, tokens);
export const notifyAttendanceAlert = (userId, tokens) => fire("ATTENDANCE_ALERT", [userId], tokens);
export const notifyBookDueReminder = (userId, tokens) => fire("BOOK_DUE_REMINDER", [userId], tokens);
export const notifyTransportUpdate = (userIds, tokens) => fire("TRANSPORT_UPDATE", userIds, tokens);
export const notifyHostelAllocation = (userId, tokens) => fire("HOSTEL_ALLOCATION", [userId], tokens);
export const notifyPasswordReset = (userId, tokens) => fire("PASSWORD_RESET", [userId], tokens);
export const notifyAccountVerification = (userId, tokens) => fire("ACCOUNT_VERIFICATION", [userId], tokens);

export const TRIGGER_DEFAULTS = DEFAULTS;
