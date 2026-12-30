import ExcelJS from "exceljs";
import type { Cell } from "@/shared/csv";

const RUPEES = '#,##0.00;[Red]-#,##0.00';

/**
 * Turns the rows a report is made of into an Excel file: text as text, headings in bold, rupee amounts and counts as real
 * numbers (so that they can be added up, and rupees show two decimals), and columns wide enough for what is in them. Text is
 * written as text and never as a formula, so a guest named "=1+1" stays a name.
 */
export async function rowsToXlsx(rows: Cell[][], sheetName: string, about: { creator: string; now?: Date }): Promise<Uint8Array> {
  const book = new ExcelJS.Workbook();
  book.creator = about.creator;
  book.created = about.now ?? new Date();
  const sheet = book.addWorksheet(sheetName.slice(0, 31));
  const widths: number[] = [];
  rows.forEach((cells, r) => {
    const row = sheet.addRow([]);
    cells.forEach((cell, c) => {
      const target = row.getCell(c + 1);
      let length: number;
      if (typeof cell === "string") { target.value = cell; length = cell.length; }
      else if ("head" in cell) { target.value = cell.head; target.font = { bold: true }; length = cell.head.length; }
      else if ("amount" in cell) { target.value = cell.amount / 100; target.numFmt = RUPEES; length = 12; }
      else { target.value = cell.count; length = 8; }
      // The cell that holds a long note or the title of the file may spill over its empty neighbours: it does not set the width.
      if (r > 0 && cells.length > 1 && !(typeof cell === "string" && cell.length > 40)) widths[c] = Math.max(widths[c] ?? 8, Math.min(60, length + 2));
    });
    if (r === 0) { row.font = { bold: true, size: 13 }; row.height = 22; }
  });
  widths.forEach((w, i) => { sheet.getColumn(i + 1).width = w; });
  return new Uint8Array(await book.xlsx.writeBuffer());
}
