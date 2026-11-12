import { z } from "zod";
import { isValidObjectId } from "mongoose";
import { NOTIFICATION_TYPES, NOTIFICATION_CHANNELS } from "./notificationTemplate.model.js";

const objectId = z.string().refine(isValidObjectId, "Invalid ID.");

export const createTemplateSchema = z.object({
  body: z.object({
    name: z.string().trim().min(1, "Template name is required."),
    type: z.enum(NOTIFICATION_TYPES),
    title: z.string().trim().min(1, "Title is required."),
    message: z.string().trim().min(1, "Message is required."),
    defaultChannels: z.array(z.enum(NOTIFICATION_CHANNELS)).min(1, "Select at least one channel.").default(["IN_APP"]),
  }),
});

export const updateTemplateSchema = z.object({
  body: createTemplateSchema.shape.body.partial().extend({ status: z.enum(["ACTIVE", "INACTIVE"]).optional() }),
  params: z.object({ id: objectId }),
});

export const getTemplateSchema = z.object({ params: z.object({ id: objectId }) });
