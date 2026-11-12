import assert from "node:assert/strict";
import { test } from "node:test";
import fs from "node:fs";
import path from "node:path";
import ExcelJS from "exceljs";
import { REPORT_TEMPLATES, findTemplate, publicTemplate } from "../src/modules/report/definitions/index.js";
import { listTemplates } from "../src/modules/report/report.service.js";
import { generateSchema, previewSchema, exportSchema } from "../src/modules/report/report.validation.js";
import { sanitizeCell, latinSafe, buildCsv, buildXlsx, buildPdf } from "../src/modules/report/report.export.js";
import { userHasPermission } from "../src/utils/permissions.util.js";

const oid = "64f1a2b3c4d5e6f7a8b9c0d1";
const userWith = (...keys) => ({ roleIds: [{ name: "CUSTOM", permissions: keys.map((key) => ({ key })) }] });
const superAdmin = { roleIds: [{ name: "SUPER_ADMIN", permissions: [] }] };

test("catalog integrity: unique keys, and every template is fully specified", () => {
  const keys = REPORT_TEMPLATES.map((t) => t.key);
  assert.equal(new Set(keys).size, keys.length, "keys must be unique");
  assert.equal(REPORT_TEMPLATES.length, 10);
  for (const t of REPORT_TEMPLATES) {
    assert.ok(t.title && t.description && t.module, `${t.key} needs title/description/module`);
    assert.match(t.permission, /^[a-z]+:[a-z]+$/, `${t.key} must name its underlying module permission`);
    assert.equal(typeof t.run, "function");
    assert.ok(typeof t.schema.safeParse === "function");
    assert.ok(Array.isArray(t.filters));
  }
});

test("publicTemplate never leaks the runner, schema or permission to the client", () => {
  const pub = publicTemplate(findTemplate("FEE_COLLECTION"));
  assert.deepEqual(Object.keys(pub).sort(), ["description", "filters", "key", "module", "title"]);
});

test("RBAC: a report needs report:read AND the underlying module's permission", () => {
  const keysFor = (user) => listTemplates(user).map((t) => t.key).sort();

  assert.deepEqual(keysFor(userWith("student:list")), [], "module permission alone is not enough");
  assert.deepEqual(keysFor(userWith("report:read")), [], "report:read alone is not enough");
  assert.deepEqual(keysFor(userWith("report:read", "student:list")), ["STUDENT_LIST"]);
  assert.deepEqual(keysFor(userWith("report:read", "finance:list")), ["EXPENSES", "FEE_COLLECTION", "FINANCIAL_SUMMARY", "OUTSTANDING_FEES"]);
  assert.equal(keysFor(superAdmin).length, 10, "super admin sees everything");

  // A Sport Officer-shaped user: report:read + student access, but NOT finance.
  const sport = userWith("report:read", "student:read", "student:list");
  assert.ok(!keysFor(sport).includes("FEE_COLLECTION"));
  assert.ok(userHasPermission(superAdmin, "anything:at-all"));
});

test("generate/preview/export request schemas", () => {
  assert.ok(generateSchema.safeParse({ body: { templateKey: "EXPENSES", filters: { from: "2026-01-01" } } }).success);
  assert.ok(!generateSchema.safeParse({ body: { templateKey: "" } }).success);
  assert.equal(previewSchema.parse({ params: { id: oid }, query: {} }).query.limit, 50);
  assert.ok(previewSchema.safeParse({ params: { id: oid }, query: { limit: "5000" } }).success, "the whole capped report can be fetched in one call (for Print)");
  assert.ok(!previewSchema.safeParse({ params: { id: oid }, query: { limit: "5001" } }).success, "but never more than the row cap");
  assert.ok(exportSchema.safeParse({ params: { id: oid }, query: { format: "pdf" } }).success);
  assert.ok(!exportSchema.safeParse({ params: { id: oid }, query: { format: "docx" } }).success);
  assert.ok(!exportSchema.safeParse({ params: { id: oid }, query: {} }).success);
});

test("date-range reports: both dates required, ISO format, from must not be after to", () => {
  const s = findTemplate("EXPENSES").schema;
  assert.ok(s.safeParse({ from: "2026-01-01", to: "2026-01-31" }).success);
  assert.ok(s.safeParse({ from: "2026-01-31", to: "2026-01-31" }).success, "a single day is valid");
  assert.ok(!s.safeParse({ from: "2026-02-01", to: "2026-01-01" }).success);
  assert.ok(!s.safeParse({ from: "01/02/2026", to: "2026-01-31" }).success);
  assert.ok(!s.safeParse({ from: "2026-01-01" }).success);
  assert.ok(!findTemplate("FINANCIAL_SUMMARY").schema.safeParse({}).success);
});

test("per-template filter schemas reject bad input and accept valid input", () => {
  assert.ok(findTemplate("EXAM_RESULTS").schema.safeParse({ examId: oid }).success);
  assert.ok(!findTemplate("EXAM_RESULTS").schema.safeParse({}).success, "an exam is required");
  assert.ok(!findTemplate("EXAM_RESULTS").schema.safeParse({ examId: "nope" }).success);
  assert.ok(findTemplate("STUDENT_LIST").schema.safeParse({}).success, "all-optional filters");
  assert.ok(findTemplate("STUDENT_LIST").schema.safeParse({ status: "ACTIVE", classId: oid, sectionId: oid }).success);
  assert.ok(!findTemplate("STUDENT_LIST").schema.safeParse({ status: "MARTIAN" }).success);
  assert.ok(!findTemplate("FEE_COLLECTION").schema.safeParse({ from: "2026-01-01", to: "2026-01-02", paymentMethod: "BITCOIN" }).success);
  assert.ok(findTemplate("OUTSTANDING_FEES").schema.safeParse({ status: "OVERDUE" }).success);
  assert.ok(!findTemplate("OUTSTANDING_FEES").schema.safeParse({ status: "PAID" }).success, "paid fees aren't outstanding");
  assert.ok(!findTemplate("LIBRARY_OVERDUE").schema.safeParse({ borrowerType: "ALIEN" }).success);
});

test("READ-ONLY GUARANTEE (flow doc §14): no report definition contains a write operation", () => {
  const dir = path.resolve("src/modules/report/definitions");
  const writes = [/\.create\(/, /\.insertMany\(/, /\.save\(/, /\.updateOne\(/, /\.updateMany\(/, /\.deleteOne\(/, /\.deleteMany\(/, /findOneAndUpdate/, /findByIdAndUpdate/, /findOneAndDelete/, /findByIdAndDelete/, /\.bulkWrite\(/, /\$out\b/, /\$merge\b/, /\.remove\(/, /\.replaceOne\(/];
  const files = fs.readdirSync(dir).filter((f) => f.endsWith(".js"));
  assert.ok(files.length >= 4);
  for (const f of files) {
    const code = fs.readFileSync(path.join(dir, f), "utf8").replace(/\/\/.*$/gm, "").replace(/\/\*[\s\S]*?\*\//g, "");
    for (const rx of writes) assert.ok(!rx.test(code), `${f} must not contain ${rx} — reports only read`);
  }
});

test("sanitizeCell neutralises spreadsheet formulas but leaves normal text and real numbers alone", () => {
  for (const evil of ["=1+1", "+SUM(A1)", "-2+3", "@cmd", "\t=x", "\r=x"]) assert.ok(sanitizeCell(evil).startsWith("'"), evil);
  assert.equal(sanitizeCell("Rahim"), "Rahim");
  assert.equal(sanitizeCell("a=b"), "a=b", "only a LEADING trigger character matters");
  assert.equal(sanitizeCell(-5), -5, "a real number is not a string and must not be altered");
  assert.equal(sanitizeCell(null), null);
});

test("latinSafe replaces characters the built-in PDF fonts can't draw", () => {
  assert.equal(latinSafe("Rahim"), "Rahim");
  assert.equal(latinSafe("José"), "José");
  // "রহিম" is 4 code points (র হ ি ম — the vowel sign ি counts on its own), so 4 placeholders.
  assert.equal(latinSafe("রহিম"), "????");
  assert.equal(latinSafe("Rahim রহিম"), "Rahim ????");
});

const sample = {
  templateTitle: "Sample",
  filterSummary: ["From 2026-01-01"],
  createdAt: new Date("2026-03-01T10:00:00Z"),
  truncated: false,
  rowCount: 3,
  columns: [
    { key: "id", label: "ID", type: "string" },
    { key: "name", label: "Name", type: "string" },
    { key: "d", label: "Date", type: "date" },
    { key: "amt", label: "Amount", type: "money" },
    { key: "p", label: "Pct", type: "percent" },
  ],
  rows: [
    ["S-1", '=HYPERLINK("http://x","y")', "2026-03-01", 1500.5, 92.25],
    ["S-2", 'Has, comma and "quotes"', "2026-03-02", 20, 50],
    ["S-3", "রহিম", "2026-03-03", 0, 0],
  ],
  summary: [{ label: "Total", value: 1520.5, type: "money" }],
};

test("CSV: UTF-8 BOM, CRLF, correct quoting, plain numbers, formulas neutralised", () => {
  const csv = buildCsv(sample);
  assert.equal(csv.charCodeAt(0), 0xfeff);
  const lines = csv.slice(1).split("\r\n");
  assert.equal(lines[0], "ID,Name,Date,Amount,Pct");
  assert.ok(lines[1].startsWith(`S-1,"'=HYPERLINK(""http://x"",""y"")",2026-03-01,1500.50,92.3`) || lines[1].includes("1500.50"));
  assert.ok(lines[1].includes("'=HYPERLINK"));
  assert.ok(lines[2].includes('"Has, comma and ""quotes"""'));
  assert.ok(lines[3].includes("রহিম"), "CSV keeps Unicode");
});

test("XLSX: valid workbook, real date cells, formulas neutralised, Unicode kept", async () => {
  const buf = await buildXlsx(sample);
  assert.equal(buf.slice(0, 2).toString(), "PK");
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buf);
  const ws = wb.getWorksheet("Report");
  let row1;
  let row3;
  ws.eachRow((r) => {
    if (String(r.getCell(1).value) === "S-1") row1 = r;
    if (String(r.getCell(1).value) === "S-3") row3 = r;
  });
  assert.ok(String(row1.getCell(2).value).startsWith("'=HYPERLINK"));
  assert.ok(row1.getCell(3).value instanceof Date);
  assert.equal(row1.getCell(4).value, 1500.5);
  assert.equal(row3.getCell(2).value, "রহিম");
});

test("PDF: valid document, handles an empty report and a many-page report", async () => {
  const one = await buildPdf(sample);
  assert.equal(one.slice(0, 5).toString(), "%PDF-");
  const empty = await buildPdf({ ...sample, rows: [], summary: [], rowCount: 0 });
  assert.equal(empty.slice(0, 5).toString(), "%PDF-");
  const many = await buildPdf({ ...sample, rows: Array.from({ length: 400 }, (_, i) => [`S-${i}`, `Student ${i}`, "2026-03-01", i, i % 100]), rowCount: 400, truncated: true });
  assert.equal(many.slice(0, 5).toString(), "%PDF-");
  assert.ok(many.length > one.length, "400 rows must produce a larger file than 3");
});
