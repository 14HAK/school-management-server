import { Router } from "express";
import asyncHandler from "../../shared/asyncHandler.js";
import ApiResponse from "../../shared/ApiResponse.js";
import authenticate from "../../middlewares/authenticate.middleware.js";
import authorize from "../../middlewares/authorize.middleware.js";
import { getNotificationSummary } from "./notificationSummary.service.js";

const router = Router();
router.use(authenticate);

// notification:list = manager-level (Admin/Super Admin). Members never see school-wide delivery stats.
router.get(
  "/",
  authorize("notification:list"),
  asyncHandler(async (req, res) => {
    res.status(200).json(new ApiResponse(200, await getNotificationSummary(), "Notification summary fetched."));
  })
);

export default router;
