import mongoose from "mongoose";
import { NOTIFICATION_CHANNELS } from "../notification-template/notificationTemplate.model.js";

export const DELIVERY_STATUSES = ["PENDING", "SENT", "FAILED"];

/**
 * "Delivery Log created per receiver → Read Status tracked" (flow doc). One row per
 * (recipient, channel): a notification sent via IN_APP + EMAIL to one person creates 2 rows, so
 * each channel's own success/failure is tracked independently.
 */
const notificationDeliverySchema = new mongoose.Schema(
  {
    notificationId: { type: mongoose.Schema.Types.ObjectId, ref: "Notification", required: true },
    userId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
    channel: { type: String, enum: NOTIFICATION_CHANNELS, required: true },
    status: { type: String, enum: DELIVERY_STATUSES, default: "PENDING" },
    sentAt: { type: Date, default: null },
    errorMessage: { type: String, default: null },
    // Meaningful for IN_APP; EMAIL/SMS rows never get a readAt (no read-receipt channel for them here).
    readAt: { type: Date, default: null },
  },
  { timestamps: true }
);

notificationDeliverySchema.index({ userId: 1, channel: 1, readAt: 1, createdAt: -1 });
notificationDeliverySchema.index({ notificationId: 1 });

const NotificationDelivery = mongoose.model("NotificationDelivery", notificationDeliverySchema);

export default NotificationDelivery;
