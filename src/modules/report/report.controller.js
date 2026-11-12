import asyncHandler from "../../shared/asyncHandler.js";
import ApiResponse from "../../shared/ApiResponse.js";
import * as reportService from "./report.service.js";

export const listTemplates = asyncHandler(async (req, res) => {
  res.status(200).json(new ApiResponse(200, reportService.listTemplates(req.user), "Report templates fetched."));
});

export const generate = asyncHandler(async (req, res) => {
  const report = await reportService.generate(req.body, req.user);
  res.status(201).json(new ApiResponse(201, { ...report, ttlHours: reportService.REPORT_TTL_HOURS }, "Report generated."));
});

export const getGenerated = asyncHandler(async (req, res) => {
  const report = await reportService.getGenerated(req.params.id, req.user, { page: req.query.page, limit: req.query.limit });
  res.status(200).json(new ApiResponse(200, report, "Report fetched."));
});

export const listMine = asyncHandler(async (req, res) => {
  res.status(200).json(new ApiResponse(200, await reportService.listMyReports(req.user), "Your recent reports fetched."));
});

export const exportGenerated = asyncHandler(async (req, res) => {
  const { buffer, contentType, filename } = await reportService.exportGenerated(req.params.id, req.user, req.query.format);
  res.setHeader("Content-Type", contentType);
  res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);
  res.setHeader("Content-Length", buffer.length);
  // Reports can hold sensitive data: never let a browser or shared proxy cache the download.
  res.setHeader("Cache-Control", "no-store");
  res.status(200).send(buffer);
});
