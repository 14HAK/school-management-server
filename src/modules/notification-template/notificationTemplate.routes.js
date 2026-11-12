import { Router } from "express";
import * as templateController from "./notificationTemplate.controller.js";
import * as notificationController from "../notification/notification.controller.js";
import authenticate from "../../middlewares/authenticate.middleware.js";
import authorize from "../../middlewares/authorize.middleware.js";
import validate from "../../middlewares/validate.middleware.js";
import { createTemplateSchema, updateTemplateSchema, getTemplateSchema } from "./notificationTemplate.validation.js";
import { sendFromTemplateSchema } from "../notification/notification.validation.js";

const router = Router();
router.use(authenticate);

router.post("/", authorize("notification:create"), validate(createTemplateSchema), templateController.createTemplate);
router.get("/", authorize("notification:list"), templateController.listTemplates);
router.get("/:id", authorize("notification:list"), validate(getTemplateSchema), templateController.getTemplate);
router.patch("/:id", authorize("notification:update"), validate(updateTemplateSchema), templateController.updateTemplate);
router.delete("/:id", authorize("notification:delete"), validate(getTemplateSchema), templateController.deleteTemplate);
router.post("/:id/send", authorize("notification:create"), validate(sendFromTemplateSchema), notificationController.sendFromTemplate);

export default router;
