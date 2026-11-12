import ExcelJS from "exceljs";
import PDFDocument from "pdfkit";

/* ------------------------------------------------------------------ */
/* Shared formatting                                                   */
/* ------------------------------------------------------------------ */

/**
 * Spreadsheet formula injection: Excel/Sheets execute a cell that starts with = + - @ (or a
 * tab/CR). Report cells contain user-controlled text (names, descriptions, book titles), so a
 * value like `=HYPERLINK("http://evil","click")` would become a live formula in the downloaded
 * file. Prefixing a single quote makes the spreadsheet treat it as plain text. Applied to every
 * STRING cell; real numbers are untouched.
 */
export const sanitizeCell = (value) => (typeof value === "string" && /^[=+\-@\t\r]/.test(value) ? `'${value}` : value);

const csvEscape = (text) => (/[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text);

/** CSV stays machine-readable: plain numbers, ISO dates, no thousands separators or currency symbols. */
const csvValue = (value, type) => {
  if (value === null || value === undefined) return "";
  if (type === "money") return Number(value).toFixed(2);
  if (type === "percent") return Number(value).toFixed(1);
  return String(sanitizeCell(value));
};

/** Human-readable text for the PDF. */
const prettyValue = (value, type) => {
  if (value === null || value === undefined) return "";
  if (type === "money") return Number(value).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  if (type === "percent") return `${Number(value).toFixed(1)}%`;
  return String(value);
};

/**
 * pdfkit's built-in fonts only cover Latin-1. Characters outside it (e.g. Bengali) would render
 * as wrong glyphs, so they're replaced with "?" — visibly "unsupported" rather than silently
 * garbled. Excel and CSV exports are full Unicode and are the right choice for such data.
 */
export const latinSafe = (text) => String(text).replace(/[^\x20-\x7E\u00A0-\u00FF]/g, "?");

const generatedLine = (report) => `Generated ${new Date(report.createdAt).toISOString().replace("T", " ").slice(0, 16)} UTC`;
const truncationNote = (report) => (report.truncated ? `Showing the first ${report.rowCount} rows — narrow the filters to see the rest.` : null);

/* ------------------------------------------------------------------ */
/* CSV                                                                 */
/* ------------------------------------------------------------------ */

export const buildCsv = (report) => {
  const lines = [report.columns.map((c) => csvEscape(String(sanitizeCell(c.label)))).join(",")];
  for (const row of report.rows) {
    lines.push(row.map((v, i) => csvEscape(csvValue(v, report.columns[i].type))).join(","));
  }
  // BOM so Excel opens the file as UTF-8 instead of guessing a legacy code page.
  return `\uFEFF${lines.join("\r\n")}\r\n`;
};

/* ------------------------------------------------------------------ */
/* Excel                                                               */
/* ------------------------------------------------------------------ */

export const buildXlsx = async (report) => {
  const workbook = new ExcelJS.Workbook();
  workbook.created = new Date(report.createdAt);
  const sheet = workbook.addWorksheet("Report");

  sheet.addRow([report.templateTitle]).font = { bold: true, size: 14 };
  if (report.filterSummary.length) sheet.addRow([report.filterSummary.join("  ·  ")]);
  sheet.addRow([generatedLine(report)]).font = { color: { argb: "FF666666" }, size: 9 };
  const note = truncationNote(report);
  if (note) sheet.addRow([note]).font = { bold: true, color: { argb: "FFB45309" } };
  sheet.addRow([]);

  const header = sheet.addRow(report.columns.map((c) => c.label));
  header.font = { bold: true };
  header.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFE5E7EB" } };
  sheet.views = [{ state: "frozen", ySplit: header.number }];

  report.columns.forEach((col, i) => {
    const column = sheet.getColumn(i + 1);
    if (col.type === "money") column.numFmt = "#,##0.00";
    if (col.type === "percent") column.numFmt = '0.0"%"';
    if (col.type === "date") column.numFmt = "yyyy-mm-dd";
    if (["money", "percent", "number"].includes(col.type)) column.alignment = { horizontal: "right" };
  });

  for (const row of report.rows) {
    sheet.addRow(
      row.map((v, i) => {
        const type = report.columns[i].type;
        // Real Date cells (not text) so the sheet can be sorted/filtered by date.
        if (type === "date" && typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v)) return new Date(`${v}T00:00:00.000Z`);
        return sanitizeCell(v);
      })
    );
  }

  if (report.summary.length) {
    sheet.addRow([]);
    for (const s of report.summary) {
      const r = sheet.addRow([s.label, sanitizeCell(s.value)]);
      r.getCell(1).font = { bold: true };
      if (s.type === "money") r.getCell(2).numFmt = "#,##0.00";
      if (s.type === "percent") r.getCell(2).numFmt = '0.0"%"';
    }
  }

  // Column widths from the content (capped), so the file is readable without manual resizing.
  report.columns.forEach((col, i) => {
    const sample = report.rows.slice(0, 200).map((r) => String(r[i] ?? "").length);
    sheet.getColumn(i + 1).width = Math.min(50, Math.max(10, col.label.length + 2, ...sample.map((n) => n + 2)));
  });

  return Buffer.from(await workbook.xlsx.writeBuffer());
};

/* ------------------------------------------------------------------ */
/* PDF                                                                 */
/* ------------------------------------------------------------------ */

export const buildPdf = (report) =>
  new Promise((resolve, reject) => {
    const landscape = report.columns.length > 6;
    const doc = new PDFDocument({ size: "A4", layout: landscape ? "landscape" : "portrait", margin: 36, bufferPages: true, info: { Title: report.templateTitle } });
    const chunks = [];
    doc.on("data", (c) => chunks.push(c));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);

    const left = doc.page.margins.left;
    const tableWidth = doc.page.width - left - doc.page.margins.right;
    const bottom = doc.page.height - doc.page.margins.bottom - 14; // leave room for the footer

    // Column widths proportional to the longest of header/content (bounded), scaled to the page.
    const weights = report.columns.map((c, i) => {
      const longest = Math.max(c.label.length, ...report.rows.slice(0, 200).map((r) => prettyValue(r[i], c.type).length));
      return Math.min(30, Math.max(6, longest));
    });
    const total = weights.reduce((a, b) => a + b, 0);
    const widths = weights.map((w) => (w / total) * tableWidth);
    const rowHeight = 16;

    const drawRow = (cells, y, { header = false } = {}) => {
      if (header) doc.rect(left, y - 3, tableWidth, rowHeight).fill("#E5E7EB").fillColor("#000000");
      let x = left;
      cells.forEach((text, i) => {
        const numeric = ["money", "percent", "number"].includes(report.columns[i].type);
        doc
          .font(header ? "Helvetica-Bold" : "Helvetica")
          .fontSize(8)
          .text(latinSafe(text), x + 3, y, { width: widths[i] - 6, height: rowHeight - 4, ellipsis: true, lineBreak: false, align: numeric ? "right" : "left" });
        x += widths[i];
      });
    };

    doc.font("Helvetica-Bold").fontSize(15).text(latinSafe(report.templateTitle), left, doc.page.margins.top);
    doc.font("Helvetica").fontSize(9).fillColor("#444444");
    if (report.filterSummary.length) doc.text(latinSafe(report.filterSummary.join("  ·  ")));
    doc.text(generatedLine(report));
    const note = truncationNote(report);
    if (note) doc.fillColor("#B45309").text(note);
    doc.fillColor("#000000").moveDown(0.8);

    const headerLabels = report.columns.map((c) => c.label);
    let y = doc.y;
    drawRow(headerLabels, y, { header: true });
    y += rowHeight;

    for (const row of report.rows) {
      if (y + rowHeight > bottom) {
        doc.addPage();
        y = doc.page.margins.top;
        drawRow(headerLabels, y, { header: true }); // repeat the header on every page
        y += rowHeight;
      }
      drawRow(row.map((v, i) => prettyValue(v, report.columns[i].type)), y);
      y += rowHeight;
    }
    if (report.rows.length === 0) doc.font("Helvetica-Oblique").fontSize(9).text("No records match these filters.", left, y + 4);

    if (report.summary.length) {
      doc.x = left;
      doc.y = Math.max(y, doc.y) + 14;
      if (doc.y + report.summary.length * 14 > bottom) {
        doc.addPage();
        doc.y = doc.page.margins.top;
      }
      for (const s of report.summary) {
        doc.font("Helvetica-Bold").fontSize(9).text(`${latinSafe(s.label)}: `, left, doc.y, { continued: true, width: tableWidth }).font("Helvetica").text(latinSafe(prettyValue(s.value, s.type)));
      }
    }

    // Page numbers, drawn last so the total page count is known.
    const range = doc.bufferedPageRange();
    for (let i = 0; i < range.count; i += 1) {
      doc.switchToPage(range.start + i);
      doc.font("Helvetica").fontSize(8).fillColor("#666666").text(`Page ${i + 1} of ${range.count}`, left, doc.page.height - doc.page.margins.bottom + 4, { width: tableWidth, align: "center", lineBreak: false });
    }
    doc.end();
  });
