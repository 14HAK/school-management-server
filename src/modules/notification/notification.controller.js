import asyncHandler from "../../shared/asyncHandler.js";
import ApiResponse from "../../shared/ApiResponse.js";
import * as notificationService from "./notification.service.js";

const paging = (query) => ({
  page: Math.max(1, Number(query.page) || 1),
  limit: Math.min(100, Number(query.limit) || 20),
});

export const composeNotification = asyncHandler(async (req, res) => {
  const { saveAsDraft, ...payload } = req.body;
  const result = saveAsDraft
    ? await notificationService.createDraft(payload, req.user._id)
    : await notificationService.sendNotification(payload, req.user._id);
  res.status(201).json(new ApiResponse(201, result, saveAsDraft ? "Saved as draft." : `Sent to ${result.recipientCount} recipient(s).`));
});

export const sendDraft = asyncHandler(async (req, res) => {
  const result = await notificationService.sendDraft(req.params.id, req.user._id);
  res.status(200).json(new ApiResponse(200, result, `Sent to ${result.recipientCount} recipient(s).`));
});

export const sendFromTemplate = asyncHandler(async (req, res) => {
  const result = await notificationService.sendFromTemplate(req.params.id, req.body, req.user._id);
  res.status(201).json(new ApiResponse(201, result, `Sent to ${result.recipientCount} recipient(s).`));
});

export const listNotifications = asyncHandler(async (req, res) => {
  const result = await notificationService.listNotifications({ ...paging(req.query), type: req.query.type, status: req.query.status, search: req.query.search });
  res.status(200).json(new ApiResponse(200, result, "Notifications fetched."));
});

export const getNotification = asyncHandler(async (req, res) => {
  res.status(200).json(new ApiResponse(200, await notificationService.getNotificationById(req.params.id), "Notification fetched."));
});

export const listMyNotifications = asyncHandler(async (req, res) => {
  const result = await notificationService.listMyNotifications(req.user._id, { ...paging(req.query), unreadOnly: req.query.unreadOnly === "true" });
  res.status(200).json(new ApiResponse(200, result, "Your notifications fetched."));
});

export const markAsRead = asyncHandler(async (req, res) => {
  res.status(200).json(new ApiResponse(200, await notificationService.markAsRead(req.params.deliveryId, req.user._id), "Marked as read."));
});

export const markAllAsRead = asyncHandler(async (req, res) => {
  res.status(200).json(new ApiResponse(200, await notificationService.markAllAsRead(req.user._id), "All marked as read."));
});
