import { z } from "zod";
import { isValidObjectId } from "mongoose";

const objectId = z.string().refine(isValidObjectId, "Invalid ID.");

export const generateSchema = z.object({
  body: z.object({
    templateKey: z.string().trim().min(1, "Choose a report."),
    filters: z.record(z.string(), z.unknown()).optional(),
  }),
});

export const reportIdSchema = z.object({ params: z.object({ id: objectId }) });

// limit is capped at 5000 = the report row cap, so "Print" can fetch the whole report in one call.
export const previewSchema = z.object({
  params: z.object({ id: objectId }),
  query: z.object({ page: z.coerce.number().int().min(1).default(1), limit: z.coerce.number().int().min(1).max(5000).default(50) }).passthrough(),
});

export const exportSchema = z.object({
  params: z.object({ id: objectId }),
  query: z.object({ format: z.enum(["csv", "xlsx", "pdf"], { message: "Choose csv, xlsx or pdf." }) }).passthrough(),
});
