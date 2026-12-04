import path from "node:path";
import PDFDocument from "pdfkit";
import ExcelJS from "exceljs";
import { pounds } from "./bill";
import type { ExportData } from "./exports";

const green = "#204535";
const soft = "#ebf1e9";
const ink = "#202722";
const isMoney = (column: string) => ["Pre-orders", "On the night", "Service", "Total", "Paid", "Balance", "Amount"].includes(column);

export async function asExcel(data: ExportData) {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = "Ain't got no cream";
  const cover = workbook.addWorksheet("Overview");
  cover.getColumn(1).width = 105;
  cover.addRow([data.title]).font = { size: 20, bold: true, color: { argb: "FF204535" } };
  data.metadata.forEach(line => {
    const row = cover.addRow([line]);
    row.alignment = { wrapText: true };
    row.height = Math.min(120, 16 * Math.ceil(line.length / 95));
  });
  for (const [index, section] of data.sections.entries()) {
    const suffix = ` (${index + 1})`;
    const safeTitle = section.name.replace(/[\\/*?:\[\]]/g, "-");
    const sheetName = safeTitle.slice(0, 31);
    const sheet = workbook.addWorksheet(workbook.getWorksheet(sheetName) ? safeTitle.slice(0, 31 - suffix.length) + suffix : sheetName);
    sheet.views = [{ state: "frozen", ySplit: 1 }];
    sheet.addRow(section.columns).eachCell(cell => {
      cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF204535" } };
      cell.font = { color: { argb: "FFFFFFFF" }, bold: true };
    });
    section.rows.forEach((values, i) => {
      const row = sheet.addRow(values);
      row.alignment = { vertical: "top", wrapText: true };
      if (i % 2 === 0) row.eachCell(cell => { cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFEBF1E9" } }; });
    });
    section.columns.forEach((heading, i) => {
      const column = sheet.getColumn(i + 1);
      column.width = Math.max(heading === "Qty" ? 7 : 15, Math.min(60, Math.max(heading.length, ...section.rows.map(row => String(row[i] ?? "").length)) + 3));
      if (isMoney(heading)) column.numFmt = '"£"#,##0.00;[Red]-"£"#,##0.00';
    });
    sheet.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: section.columns.length } };
  }
  return Buffer.from(await workbook.xlsx.writeBuffer());
}

export function asPdf(data: ExportData) {
  return new Promise<Buffer>((resolve, reject) => {
    const doc = new PDFDocument({ size: "A4", margin: 43, bufferPages: true, info: { Title: data.title, Author: "Ain't got no cream" } });
    const fonts = path.join(process.cwd(), "node_modules/pdfjs-dist/standard_fonts");
    doc.registerFont("Body", path.join(fonts, "LiberationSans-Regular.ttf"));
    doc.registerFont("Bold", path.join(fonts, "LiberationSans-Bold.ttf"));
    const chunks: Buffer[] = [];
    doc.on("data", chunk => chunks.push(chunk));
    doc.on("error", reject);
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    const x = doc.page.margins.left;
    const width = doc.page.width - 2 * x;
    const bottom = doc.page.height - 60;
    doc.font("Bold").fillColor(green).fontSize(25).text(data.title, x, 43, { width });
    doc.moveDown(0.5).font("Body").fontSize(11).fillColor(ink);
    for (const line of data.metadata) doc.text(line, { width, paragraphGap: 4 });
    if (!data.sections.length) doc.moveDown().text("No entries yet.");
    for (const section of data.sections) {
      const weights = section.columns.map(column => column === "Qty" ? 0.42 : /notes|requests|choices|participants|dietary/i.test(column) ? 1.35 : 1);
      const combinedWeight = weights.reduce<number>((a, b) => a + b, 0);
      const widths = weights.map(weight => width * weight / combinedWeight);
      function cells(values: string[], y: number, height: number, header = false, alternate = false) {
        if (header || alternate) doc.rect(x, y, width, height).fill(header ? green : soft);
        let left = x;
        for (const [index, value] of values.entries()) {
          doc.font(header ? "Bold" : "Body").fontSize(9).fillColor(header ? "#ffffff" : ink)
            .text(value, left + 6, y + 5, { width: widths[index] - 12, height: height - 8, ellipsis: true });
          left += widths[index];
        }
        doc.x = x;
        doc.y = y + height;
      }
      function sectionHeader(continued = false) {
        doc.moveDown(0.8).font("Bold").fontSize(14).fillColor(green).text(section.name + (continued ? " (continued)" : ""), x, doc.y, { width });
        cells(section.columns, doc.y + 5, 28, true);
      }
      if (doc.y > bottom - 88) doc.addPage();
      sectionHeader();
      section.rows.forEach((row, index) => {
        const values = row.map((value, i) => typeof value === "number" && isMoney(section.columns[i]) ? pounds(Math.round(value * 100)) : String(value));
        doc.font("Body").fontSize(9);
        const content = values.map((value, i) => {
          const measure = { width: widths[i] - 12 };
          const segments: string[] = [];
          let remaining = Array.from(value);
          while (doc.heightOfString(remaining.join(""), measure) > 520) {
            let low = 1;
            let high = remaining.length;
            while (low < high) {
              const middle = Math.ceil((low + high) / 2);
              if (doc.heightOfString(remaining.slice(0, middle).join(""), measure) <= 520) low = middle;
              else high = middle - 1;
            }
            let segment = remaining.slice(0, low).join("");
            const word = segment.lastIndexOf(" ");
            if (word > segment.length * 0.8) segment = segment.slice(0, word + 1);
            segments.push(segment);
            remaining = remaining.slice(Array.from(segment).length);
          }
          return [...segments, remaining.join("")];
        });
        for (let part = 0; part < Math.max(...content.map(values => values.length)); part++) {
          const segment = content.map(values => values[part] ?? "");
          doc.font("Body").fontSize(9);
          const height = Math.max(21, ...segment.map((value, i) => doc.heightOfString(value, { width: widths[i] - 12 }) + 11));
          if (doc.y + height > bottom) { doc.addPage(); sectionHeader(true); }
          cells(segment, doc.y, Math.min(height, bottom - doc.y), false, index % 2 === 0);
        }
      });
    }
    const pages = doc.bufferedPageRange();
    for (let page = 0; page < pages.count; page++) {
      doc.switchToPage(page + pages.start);
      doc.font("Body").fontSize(8).fillColor(green).text(`Ain't got no cream  •  ${page + 1} / ${pages.count}`, x, bottom + 4, { width, align: "right", lineBreak: false });
    }
    doc.end();
  });
}
