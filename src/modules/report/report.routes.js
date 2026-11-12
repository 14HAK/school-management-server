import { Router } from "express";
import * as reportController from "./report.controller.js";
import authenticate from "../../middlewares/authenticate.middleware.js";
import authorize from "../../middlewares/authorize.middleware.js";
import validate from "../../middlewares/validate.middleware.js";
import { generateSchema, previewSchema, exportSchema } from "./report.validation.js";

const router = Router();
router.use(authenticate);

// `report:read` gets you in; each template additionally requires its own module's permission
// (checked in the service — it depends on WHICH report was asked for, so it can't be static here).
router.get("/templates", authorize("report:read"), reportController.listTemplates);
router.get("/history", authorize("report:read"), reportController.listMine);
router.post("/generate", authorize("report:read"), validate(generateSchema), reportController.generate);
router.get("/generated/:id", authorize("report:read"), validate(previewSchema), reportController.getGenerated);
router.get("/generated/:id/export", authorize("report:read"), validate(exportSchema), reportController.exportGenerated);

export default router;
