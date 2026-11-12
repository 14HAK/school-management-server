import GeneratedReport from "./generatedReport.model.js";
import { REPORT_TEMPLATES, findTemplate, publicTemplate } from "./definitions/index.js";
import { MAX_ROWS } from "./definitions/helpers.js";
import { buildCsv, buildXlsx, buildPdf } from "./report.export.js";
import ApiError from "../../shared/ApiError.js";
import { userHasPermission } from "../../utils/permissions.util.js";

/** How long a generated report stays downloadable ("Download (may have an expiry)", flow doc §14). */
export const REPORT_TTL_HOURS = 24;
const PREVIEW_ROWS = 100;

/**
 * Two checks, both required: the general `report:read`, AND the permission of the module the
 * report reads from ("Sensitive reports respect the same RBAC permissions as their underlying
 * module", flow doc §14). A Sport Officer can hold report:read yet still can't run the Finance
 * reports, because they don't hold finance:list.
 */
const canRun = (user, template) => userHasPermission(user, "report:read") && userHasPermission(user, template.permission);

export const listTemplates = (user) => REPORT_TEMPLATES.filter((t) => canRun(user, t)).map(publicTemplate);

const summaryOf = (report) => ({
  id: report._id,
  templateKey: report.templateKey,
  templateTitle: report.templateTitle,
  filterSummary: report.filterSummary,
  rowCount: report.rowCount,
  truncated: report.truncated,
  createdAt: report.createdAt,
  expiresAt: report.expiresAt,
});

/**
 * Runs the report ONCE and stores the result as a snapshot. Preview and every export read that
 * snapshot, so what you previewed is exactly what you download. Report runners only ever read
 * (find/aggregate) — nothing here writes to a source collection.
 */
export const generate = async ({ templateKey, filters }, user) => {
  const template = findTemplate(templateKey);
  if (!template) throw ApiError.notFound("Unknown report.");
  if (!canRun(user, template)) throw ApiError.forbidden("You don't have permission to run this report.");

  const parsed = template.schema.safeParse(filters ?? {});
  if (!parsed.success) {
    throw ApiError.badRequest(
      "Check the report filters.",
      parsed.error.issues.map((i) => ({ field: i.path.join(".") || "filters", message: i.message }))
    );
  }

  // Ask for one row more than the cap, purely to learn whether there IS more.
  const result = await template.run(parsed.data, { limit: MAX_ROWS + 1 });
  const truncated = result.rows.length > MAX_ROWS;
  const rows = truncated ? result.rows.slice(0, MAX_ROWS) : result.rows;

  const report = await GeneratedReport.create({
    templateKey: template.key,
    templateTitle: template.title,
    filters: parsed.data,
    filterSummary: result.filterSummary ?? [],
    columns: result.columns,
    rows,
    summary: result.summary ?? [],
    rowCount: rows.length,
    truncated,
    generatedBy: user._id,
    expiresAt: new Date(Date.now() + REPORT_TTL_HOURS * 60 * 60 * 1000),
  });

  return { ...summaryOf(report), columns: report.columns, summary: report.summary, rows: rows.slice(0, PREVIEW_ROWS), previewRows: Math.min(rows.length, PREVIEW_ROWS) };
};

/** Loads a snapshot the caller is allowed to see: owner (or Super Admin), unexpired, template still permitted. */
const loadAccessible = async (id, user) => {
  const report = await GeneratedReport.findById(id);
  if (!report) throw ApiError.notFound("This report was not found. It may have expired — generate it again.");

  // The TTL sweep runs roughly once a minute, so check the expiry ourselves: an expired file must not be downloadable in the gap.
  if (report.expiresAt.getTime() <= Date.now()) throw new ApiError(410, "This report has expired. Generate it again.");

  const isOwner = String(report.generatedBy) === String(user._id);
  const isSuperAdmin = (user.roleIds || []).some((r) => r.name === "SUPER_ADMIN");
  if (!isOwner && !isSuperAdmin) throw ApiError.forbidden("You can only open reports you generated.");

  // Permissions can be revoked after generation — re-check so a stored snapshot isn't a way around that.
  const template = findTemplate(report.templateKey);
  if (!template || !canRun(user, template)) throw ApiError.forbidden("You no longer have permission to view this report.");

  return report;
};

export const getGenerated = async (id, user, { page, limit }) => {
  const report = await loadAccessible(id, user);
  const start = (page - 1) * limit;
  return {
    ...summaryOf(report),
    columns: report.columns,
    summary: report.summary,
    rows: report.rows.slice(start, start + limit),
    pagination: { page, limit, total: report.rows.length, pages: Math.max(1, Math.ceil(report.rows.length / limit)) },
  };
};

export const listMyReports = async (user) => {
  const reports = await GeneratedReport.find({ generatedBy: user._id, expiresAt: { $gt: new Date() } })
    .select("templateKey templateTitle filterSummary rowCount truncated createdAt expiresAt")
    .sort("-createdAt")
    .limit(20);
  // A template the user can no longer run shouldn't be offered back to them.
  return reports.filter((r) => {
    const t = findTemplate(r.templateKey);
    return t && canRun(user, t);
  }).map(summaryOf);
};

const FORMATS = {
  csv: { contentType: "text/csv; charset=utf-8", extension: "csv", build: (r) => Buffer.from(buildCsv(r), "utf8") },
  xlsx: { contentType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", extension: "xlsx", build: buildXlsx },
  pdf: { contentType: "application/pdf", extension: "pdf", build: buildPdf },
};

export const exportGenerated = async (id, user, format) => {
  const spec = FORMATS[format];
  if (!spec) throw ApiError.badRequest("Unsupported export format.");

  const report = await loadAccessible(id, user);
  const buffer = await spec.build(report.toObject());
  // Template keys are fixed constants (no user input), so the filename is safe in a header.
  const filename = `${report.templateKey.toLowerCase().replace(/_/g, "-")}-${new Date(report.createdAt).toISOString().slice(0, 10)}.${spec.extension}`;
  return { buffer, contentType: spec.contentType, filename };
};
