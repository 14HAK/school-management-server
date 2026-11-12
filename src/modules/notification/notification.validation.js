import { z } from "zod";
import { isValidObjectId } from "mongoose";
import { AUDIENCE_TYPES, PRIORITIES, NOTIFICATION_STATUSES } from "./notification.model.js";
import { NOTIFICATION_TYPES, NOTIFICATION_CHANNELS } from "../notification-template/notificationTemplate.model.js";

const objectId = z.string().refine(isValidObjectId, "Invalid ID.");

const audienceSchema = z
  .object({
    type: z.enum(AUDIENCE_TYPES),
    classId: objectId.optional(),
    sectionId: objectId.optional(),
    userIds: z.array(objectId).optional(),
  })
  .refine((a) => a.type !== "CUSTOM" || (a.userIds && a.userIds.length > 0), {
    message: "Select at least one recipient for a custom audience.",
    path: ["userIds"],
  });

export const composeNotificationSchema = z.object({
  body: z.object({
    title: z.string().trim().min(1, "Title is required."),
    message: z.string().trim().min(1, "Message is required."),
    type: z.enum(NOTIFICATION_TYPES).default("GENERAL"),
    priority: z.enum(PRIORITIES).default("NORMAL"),
    channels: z.array(z.enum(NOTIFICATION_CHANNELS)).min(1, "Select at least one channel."),
    audience: audienceSchema,
    saveAsDraft: z.boolean().default(false),
  }),
});

export const sendFromTemplateSchema = z.object({
  body: z.object({
    audience: audienceSchema,
    tokens: z.record(z.string(), z.union([z.string(), z.number()])).optional(),
    priority: z.enum(PRIORITIES).optional(),
  }),
  params: z.object({ id: objectId }),
});

export const notificationIdSchema = z.object({ params: z.object({ id: objectId }) });
export const deliveryIdSchema = z.object({ params: z.object({ deliveryId: objectId }) });

export const listNotificationsSchema = z.object({
  query: z.object({ type: z.enum(NOTIFICATION_TYPES).optional(), status: z.enum(NOTIFICATION_STATUSES).optional() }).passthrough(),
});

export const listMySchema = z.object({
  query: z.object({ unreadOnly: z.enum(["true", "false"]).optional() }).passthrough(),
});
