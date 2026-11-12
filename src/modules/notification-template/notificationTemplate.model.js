import mongoose from "mongoose";

/** Matches the flow doc's 11 automatic triggers, plus GENERAL for hand-composed notifications. */
export const NOTIFICATION_TYPES = [
  "GENERAL",
  "ADMISSION",
  "FEE_DUE",
  "FEE_PAYMENT",
  "EXAM_SCHEDULE",
  "EXAM_RESULT",
  "ATTENDANCE_ALERT",
  "BOOK_DUE_REMINDER",
  "TRANSPORT_UPDATE",
  "HOSTEL_ALLOCATION",
  "PASSWORD_RESET",
  "ACCOUNT_VERIFICATION",
];
export const NOTIFICATION_CHANNELS = ["IN_APP", "EMAIL", "SMS", "PUSH"];

const notificationTemplateSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true },
    type: { type: String, enum: NOTIFICATION_TYPES, required: true },
    // {{tokens}} are resolved at send time (e.g. {{studentName}}, {{amount}}, {{dueDate}}).
    title: { type: String, required: true, trim: true },
    message: { type: String, required: true, trim: true },
    defaultChannels: { type: [{ type: String, enum: NOTIFICATION_CHANNELS }], default: ["IN_APP"] },
    status: { type: String, enum: ["ACTIVE", "INACTIVE"], default: "ACTIVE" },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
    isDeleted: { type: Boolean, default: false },
  },
  { timestamps: true }
);

notificationTemplateSchema.index({ name: 1 });
notificationTemplateSchema.index({ type: 1, status: 1 });

const NotificationTemplate = mongoose.model("NotificationTemplate", notificationTemplateSchema);

export default NotificationTemplate;
