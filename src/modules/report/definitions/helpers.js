import { z } from "zod";
import { isValidObjectId } from "mongoose";

/** Hard cap per report. Anything beyond it is cut and flagged `truncated`, with a prompt to narrow the filters. */
export const MAX_ROWS = 5000;

export const objectId = z.string().refine(isValidObjectId, "Invalid selection.");
const isoDay = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use a date like 2026-03-31.");

/** `from`/`to` as YYYY-MM-DD, both required, from <= to. */
export const dateRangeFields = {
  from: isoDay,
  to: isoDay,
};
export const withDateOrder = (schema) => schema.refine((f) => f.from <= f.to, { message: "“From” must not be after “To”.", path: ["to"] });

/** Inclusive day bounds in UTC: the whole of the `to` day counts. */
export const dayBounds = ({ from, to }) => ({
  start: new Date(`${from}T00:00:00.000Z`),
  end: new Date(`${to}T23:59:59.999Z`),
});

export const isoDate = (value) => (value ? new Date(value).toISOString().slice(0, 10) : "");

export const money = (n) => Math.round((Number(n) || 0) * 100) / 100;

export const DATE_FILTERS = [
  { key: "from", label: "From", kind: "date", required: true },
  { key: "to", label: "To", kind: "date", required: true },
];

export const titleCase = (text) => {
  const t = String(text).toLowerCase().split("_").join(" ");
  return t.charAt(0).toUpperCase() + t.slice(1);
};
