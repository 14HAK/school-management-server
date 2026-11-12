import Notification from "../notification/notification.model.js";
import NotificationDelivery from "../notification-delivery/notificationDelivery.model.js";

/** Computed on read — same reasoning as every other *-summary module. */
export const getNotificationSummary = async () => {
  const now = new Date();
  const startOfToday = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));

  const [sentTotal, sentToday, drafts, systemGenerated, deliveryAgg] = await Promise.all([
    Notification.countDocuments({ status: "SENT" }),
    Notification.countDocuments({ status: "SENT", sentAt: { $gte: startOfToday } }),
    Notification.countDocuments({ status: "DRAFT" }),
    Notification.countDocuments({ status: "SENT", isSystemGenerated: true }),
    NotificationDelivery.aggregate([{ $group: { _id: { channel: "$channel", status: "$status" }, count: { $sum: 1 } } }]),
  ]);

  const byChannel = {};
  let failed = 0;
  let totalDeliveries = 0;
  for (const row of deliveryAgg) {
    const { channel, status } = row._id;
    byChannel[channel] ??= { SENT: 0, FAILED: 0, PENDING: 0 };
    byChannel[channel][status] += row.count;
    totalDeliveries += row.count;
    if (status === "FAILED") failed += row.count;
  }

  return { sentTotal, sentToday, drafts, systemGenerated, totalDeliveries, failedDeliveries: failed, byChannel };
};
