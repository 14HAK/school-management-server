import asyncHandler from "../../shared/asyncHandler.js";
import ApiResponse from "../../shared/ApiResponse.js";
import * as templateService from "./notificationTemplate.service.js";

export const createTemplate = asyncHandler(async (req, res) => {
  res.status(201).json(new ApiResponse(201, await templateService.createTemplate(req.body, req.user._id), "Template created."));
});
export const listTemplates = asyncHandler(async (req, res) => {
  const result = await templateService.listTemplates({
    page: Math.max(1, Number(req.query.page) || 1),
    limit: Math.min(100, Number(req.query.limit) || 20),
    search: req.query.search,
    type: req.query.type,
    status: req.query.status,
  });
  res.status(200).json(new ApiResponse(200, result, "Templates fetched."));
});
export const getTemplate = asyncHandler(async (req, res) => {
  res.status(200).json(new ApiResponse(200, await templateService.getTemplateById(req.params.id), "Template fetched."));
});
export const updateTemplate = asyncHandler(async (req, res) => {
  res.status(200).json(new ApiResponse(200, await templateService.updateTemplate(req.params.id, req.body), "Template updated."));
});
export const deleteTemplate = asyncHandler(async (req, res) => {
  await templateService.deleteTemplate(req.params.id);
  res.status(200).json(new ApiResponse(200, null, "Template deleted."));
});
