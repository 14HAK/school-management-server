import mongoose from "mongoose";

/**
 * A generated report is a SNAPSHOT: Generate runs the query once and stores the result, and
 * Preview + every Export read that same snapshot. That is what makes "Reports always read from
 * historical data and never mutate source records" (flow doc §14) hold end to end — the numbers
 * you previewed are exactly the numbers you download, even if the source data changes in between.
 *
 * "Download (may have an expiry)" (flow doc): `expiresAt` + a TTL index delete the snapshot
 * automatically. The service also checks `expiresAt` itself, because Mongo's TTL sweep only runs
 * about once a minute and an expired file must not be downloadable in that gap.
 *
 * Each row doubles as an audit record of who generated what, when, with which filters.
 */
const columnSchema = new mongoose.Schema(
  {
    key: { type: String, required: true },
    label: { type: String, required: true },
    type: { type: String, enum: ["string", "number", "money", "percent", "date"], default: "string" },
  },
  { _id: false }
);

const generatedReportSchema = new mongoose.Schema(
  {
    templateKey: { type: String, required: true },
    templateTitle: { type: String, required: true },
    filters: { type: mongoose.Schema.Types.Mixed, default: {} },
    // Human-readable version of the filters ("Class: Six · From: 2026-01-01"), so the preview and
    // every export can show what the report covers without re-deriving it.
    filterSummary: { type: [String], default: [] },
    columns: { type: [columnSchema], required: true },
    rows: { type: [mongoose.Schema.Types.Mixed], default: [] }, // arrays aligned to `columns`
    summary: { type: [mongoose.Schema.Types.Mixed], default: [] }, // [{ label, value, type }]
    rowCount: { type: Number, default: 0 },
    truncated: { type: Boolean, default: false },
    generatedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
    expiresAt: { type: Date, required: true },
  },
  { timestamps: true }
);

generatedReportSchema.index({ generatedBy: 1, createdAt: -1 });
generatedReportSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

const GeneratedReport = mongoose.model("GeneratedReport", generatedReportSchema);

export default GeneratedReport;
