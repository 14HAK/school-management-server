import mongoose from "mongoose";
import { NOTIFICATION_TYPES, NOTIFICATION_CHANNELS } from "../notification-template/notificationTemplate.model.js";

export const AUDIENCE_TYPES = ["STUDENTS", "TEACHERS", "STAFF", "GUARDIANS", "ADMINS", "CUSTOM"];
export const PRIORITIES = ["LOW", "NORMAL", "HIGH", "URGENT"];
export const NOTIFICATION_STATUSES = ["DRAFT", "SENT"];

const audienceSchema = new mongoose.Schema(
  {
    type: { type: String, enum: AUDIENCE_TYPES, required: true },
    // Optional narrowing for STUDENTS (e.g. "just class 6B"); ignored for other audience types.
    classId: { type: mongoose.Schema.Types.ObjectId, ref: "Class", default: null },
    sectionId: { type: mongoose.Schema.Types.ObjectId, ref: "Section", default: null },
    // Only used when type is CUSTOM.
    userIds: { type: [{ type: mongoose.Schema.Types.ObjectId, ref: "User" }], default: [] },
  },
  { _id: false }
);

const notificationSchema = new mongoose.Schema(
  {
    // The resolved/final text is stored even when sent from a template — a later template edit
    // must never retroactively change what was already sent (same snapshot principle as
    // BookIssue's borrower snapshot).
    title: { type: String, required: true, trim: true },
    message: { type: String, required: true, trim: true },
    type: { type: String, enum: NOTIFICATION_TYPES, default: "GENERAL" },
    priority: { type: String, enum: PRIORITIES, default: "NORMAL" },
    channels: {
      type: [{ type: String, enum: NOTIFICATION_CHANNELS }],
      required: true,
      validate: [(v) => v.length > 0, "Select at least one channel."],
    },
    templateId: { type: mongoose.Schema.Types.ObjectId, ref: "NotificationTemplate", default: null },
    audience: { type: audienceSchema, required: true },
    recipientCount: { type: Number, default: 0 },
    status: { type: String, enum: NOTIFICATION_STATUSES, default: "DRAFT" },
    // true for the 11 automatic triggers (flow doc); false for one an admin composed by hand.
    isSystemGenerated: { type: Boolean, default: false },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
    sentAt: { type: Date, default: null },
  },
  { timestamps: true }
);

notificationSchema.index({ status: 1, createdAt: -1 });
notificationSchema.index({ type: 1 });

const Notification = mongoose.model("Notification", notificationSchema);

export default Notification;
