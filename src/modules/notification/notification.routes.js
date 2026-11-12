import { Router } from "express";
import * as notificationController from "./notification.controller.js";
import authenticate from "../../middlewares/authenticate.middleware.js";
import authorize from "../../middlewares/authorize.middleware.js";
import validate from "../../middlewares/validate.middleware.js";
import { composeNotificationSchema, notificationIdSchema, deliveryIdSchema, listNotificationsSchema, listMySchema } from "./notification.validation.js";

const router = Router();
router.use(authenticate);

router.post("/", authorize("notification:create"), validate(composeNotificationSchema), notificationController.composeNotification);
router.get("/", authorize("notification:list"), validate(listNotificationsSchema), notificationController.listNotifications);

// Static routes BEFORE /:id so they aren't swallowed as an id param.
router.get("/my", authorize("notification:read"), validate(listMySchema), notificationController.listMyNotifications);
router.post("/my/read-all", authorize("notification:read"), notificationController.markAllAsRead);
router.post("/deliveries/:deliveryId/read", authorize("notification:read"), validate(deliveryIdSchema), notificationController.markAsRead);

router.get("/:id", authorize("notification:list"), validate(notificationIdSchema), notificationController.getNotification);
router.post("/:id/send", authorize("notification:create"), validate(notificationIdSchema), notificationController.sendDraft);

export default router;
