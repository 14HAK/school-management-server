import { financeReports } from "./finance.js";
import { academicReports } from "./academics.js";
import { operationsReports } from "./operations.js";

/**
 * The report catalog ("Select Report Template", flow doc §14). Templates live in code rather
 * than the database on purpose: each one is a reviewed query, so an admin can't author an
 * arbitrary query against sensitive collections. Adding a report = adding an entry here.
 *
 * Every template names the permission of its UNDERLYING module — "Sensitive reports respect the
 * same RBAC permissions as their underlying module" (flow doc §14) — which the service checks in
 * addition to the general `report:read`.
 */
export const REPORT_TEMPLATES = [...financeReports, ...academicReports, ...operationsReports];

export const findTemplate = (key) => REPORT_TEMPLATES.find((t) => t.key === key);

/** What the UI needs to render the picker and the filter form — never the runner or schema. */
export const publicTemplate = (t) => ({
  key: t.key,
  title: t.title,
  description: t.description,
  module: t.module,
  filters: t.filters,
});
