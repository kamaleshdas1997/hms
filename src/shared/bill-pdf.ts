import fontkit from "@pdf-lib/fontkit";
import { PDFDocument, rgb, type PDFFont, type PDFPage } from "pdf-lib";
import type { BillSnapshot } from "./bills";
import type { CreditNoteSnapshot } from "./credit-notes";
import { rupees } from "./money";

const A4: [number, number] = [595.28, 841.89];
const MARGIN = 40;
const INK = rgb(0.1, 0.12, 0.12);
const MUTED = rgb(0.4, 0.43, 0.43);
const RULE = rgb(0.75, 0.78, 0.78);

/** Fonts with the rupee sign. The standard PDF fonts have no ₹, so a font is embedded (a small subset of DejaVu Sans). */
export interface PdfFonts { regular: Uint8Array; bold: Uint8Array }

/** Drawing helpers shared by the bill and the credit note. */
function kit(regular: PDFFont) {
  const text = (p: PDFPage, value: string, x: number, at: number, size = 10, font: PDFFont = regular, color = INK) =>
    p.drawText(value, { x, y: at, size, font, color });
  const textRight = (p: PDFPage, value: string, edge: number, at: number, size = 10, font: PDFFont = regular) =>
    text(p, value, edge - font.widthOfTextAtSize(value, size), at, size, font);
  const wrap = (value: string, width: number, size: number, font: PDFFont): string[] => {
    const lines: string[] = [];
    for (const paragraph of value.split(/\r?\n/)) {
      let line = "";
      for (const word of paragraph.split(/\s+/).filter(Boolean)) {
        const next = line ? `${line} ${word}` : word;
        if (font.widthOfTextAtSize(next, size) > width && line) { lines.push(line); line = word; } else line = next;
      }
      lines.push(line);
    }
    return lines;
  };
  const rule = (p: PDFPage, at: number) => p.drawLine({ start: { x: MARGIN, y: at }, end: { x: A4[0] - MARGIN, y: at }, thickness: 0.6, color: RULE });
  return { text, textRight, wrap, rule };
}

const percent = (bp: number) => `${bp / 100}%`;
const when = (iso: string, timeZone: string) =>
  new Intl.DateTimeFormat("en-IN", { timeZone, day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit", hour12: true }).format(new Date(iso));

/**
 * The PDF of an issued bill, made from what the bill said when it was issued, so it is the same on every device, now or
 * years later, and needs no internet. A GST registered hotel's bill shows its GSTIN, SAC, taxable value, CGST and SGST;
 * a hotel that is not registered gets a plain bill with no GST fields.
 */
export async function billPdf(bill: BillSnapshot, fonts: PdfFonts): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.registerFontkit(fontkit);
  const regular = await doc.embedFont(fonts.regular, { subset: true });
  const bold = await doc.embedFont(fonts.bold, { subset: true });
  doc.setTitle(`Bill ${bill.number}`);
  doc.setSubject(bill.hotel.name);
  doc.setProducer("Hotel Management");
  doc.setCreator("Hotel Management");
  doc.setCreationDate(new Date(bill.issuedAt));

  const tz = bill.hotel.timeZone ?? "Asia/Kolkata";
  const tax = bill.hotel.gstRegistered && bill.gstCharged;
  let page = doc.addPage(A4);
  let y = A4[1] - MARGIN;
  const right = A4[0] - MARGIN;

  const { text, textRight, wrap, rule } = kit(regular);

  // Heading: the hotel on the left, the bill on the right.
  text(page, bill.hotel.name, MARGIN, y - 14, 16, bold);
  let left = y - 30;
  for (const line of wrap([bill.hotel.address, bill.hotel.state].filter(Boolean).join(", "), 280, 9, regular)) {
    if (line) { text(page, line, MARGIN, left, 9, regular, MUTED); left -= 12; }
  }
  if (bill.hotel.gstRegistered && bill.hotel.gstin) { text(page, `GSTIN: ${bill.hotel.gstin}`, MARGIN, left, 10, bold); left -= 14; }
  textRight(page, tax ? "TAX INVOICE" : "BILL", right, y - 14, 16, bold);
  textRight(page, `Bill no. ${bill.number}`, right, y - 32, 10, bold);
  textRight(page, `Date: ${when(bill.issuedAt, tz)}`, right, y - 46, 9, regular);
  y = Math.min(left, y - 60) - 8;
  rule(page, y);
  y -= 18;

  // Guest and stay.
  text(page, "Guest", MARGIN, y, 8, regular, MUTED);
  text(page, "Stay", 330, y, 8, regular, MUTED);
  y -= 13;
  text(page, bill.guest.name, MARGIN, y, 11, bold);
  text(page, `${bill.stay.checkIn} to ${bill.stay.checkOut}`, 330, y, 10);
  y -= 13;
  let guestY = y;
  for (const line of [bill.guest.phone, ...wrap(bill.guest.address, 260, 9, regular)].filter(Boolean)) { text(page, line, MARGIN, guestY, 9, regular, MUTED); guestY -= 12; }
  if (tax) text(page, `SAC ${bill.sac} (accommodation services)`, 330, y, 9, regular, MUTED);
  y = guestY - 8;
  rule(page, y);
  y -= 16;

  // Lines. Columns depend on whether GST is charged.
  const cols = tax
    ? { qty: 280, taxable: 365, rate: 420, gst: 485, amount: right }
    : { qty: 380, taxable: 0, rate: 0, gst: 0, amount: right };
  const header = (p: PDFPage, at: number) => {
    text(p, "Description", MARGIN, at, 8, bold, MUTED);
    textRight(p, "Qty", cols.qty, at, 8, bold);
    if (tax) {
      textRight(p, "Taxable value", cols.taxable, at, 8, bold);
      textRight(p, "GST %", cols.rate, at, 8, bold);
      textRight(p, "GST", cols.gst, at, 8, bold);
    }
    textRight(p, tax ? "Amount" : "Amount", cols.amount, at, 8, bold);
  };
  header(page, y);
  y -= 8;
  rule(page, y);
  y -= 15;
  for (const line of bill.lines) {
    const description = wrap(line.description, (tax ? 200 : 300), 10, regular);
    if (y - description.length * 12 < 170) {
      page = doc.addPage(A4);
      y = A4[1] - MARGIN;
      header(page, y);
      y -= 8;
      rule(page, y);
      y -= 15;
    }
    const top = y;
    for (const d of description) { text(page, d, MARGIN, y, 10); y -= 12; }
    textRight(page, String(line.quantity), cols.qty, top, 10);
    if (tax) {
      textRight(page, rupees(line.basePaise), cols.taxable, top, 10);
      textRight(page, percent(line.gstRateBp), cols.rate, top, 10);
      textRight(page, rupees(line.gstPaise), cols.gst, top, 10);
    }
    textRight(page, rupees(line.totalPaise), cols.amount, top, 10);
    y -= 4;
  }
  rule(page, y + 2);
  y -= 14;

  // Totals.
  if (y < 150) { page = doc.addPage(A4); y = A4[1] - MARGIN; }
  const row = (label: string, value: string, strong = false) => {
    text(page, label, 360, y, strong ? 11 : 10, strong ? bold : regular);
    textRight(page, value, right, y, strong ? 11 : 10, strong ? bold : regular);
    y -= strong ? 18 : 14;
  };
  if (tax) {
    row("Taxable value", rupees(bill.totals.basePaise));
    row("CGST", rupees(bill.totals.cgstPaise));
    row("SGST", rupees(bill.totals.sgstPaise));
  }
  rule(page, y + 8);
  y -= 4;
  row("Total", rupees(bill.totals.totalPaise), true);
  y -= 14;
  text(page, tax ? "Amounts are in Indian rupees. Tax is charged under CGST and SGST." : "Amounts are in Indian rupees.", MARGIN, y, 8, regular, MUTED);
  y -= 11;
  text(page, "This is a computer generated bill.", MARGIN, y, 8, regular, MUTED);

  const pages = doc.getPages();
  pages.forEach((p, i) => {
    if (pages.length > 1) textRight(p, `Page ${i + 1} of ${pages.length}`, right, 24, 8, regular);
    text(p, bill.number, MARGIN, 24, 8, regular, MUTED);
  });
  return doc.save();
}

/**
 * The PDF of a credit note: its own number, the bill it points to, the reason, and what is credited with the GST in it.
 * It is made from what the note said when it was issued.
 */
export async function creditNotePdf(note: CreditNoteSnapshot, fonts: PdfFonts): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.registerFontkit(fontkit);
  const regular = await doc.embedFont(fonts.regular, { subset: true });
  const bold = await doc.embedFont(fonts.bold, { subset: true });
  doc.setTitle(`Credit note ${note.number}`);
  doc.setSubject(note.hotel.name);
  doc.setProducer("Hotel Management");
  doc.setCreator("Hotel Management");
  doc.setCreationDate(new Date(note.issuedAt));
  const { text, textRight, wrap, rule } = kit(regular);
  const tz = note.hotel.timeZone ?? "Asia/Kolkata";
  const tax = note.hotel.gstRegistered && note.gstCharged;
  const page = doc.addPage(A4);
  const right = A4[0] - MARGIN;
  let y = A4[1] - MARGIN;

  text(page, note.hotel.name, MARGIN, y - 14, 16, bold);
  let left = y - 30;
  for (const line of wrap([note.hotel.address, note.hotel.state].filter(Boolean).join(", "), 280, 9, regular)) {
    if (line) { text(page, line, MARGIN, left, 9, regular, MUTED); left -= 12; }
  }
  if (note.hotel.gstRegistered && note.hotel.gstin) { text(page, `GSTIN: ${note.hotel.gstin}`, MARGIN, left, 10, bold); left -= 14; }
  textRight(page, "CREDIT NOTE", right, y - 14, 16, bold);
  textRight(page, `Credit note no. ${note.number}`, right, y - 32, 10, bold);
  textRight(page, `Date: ${when(note.issuedAt, tz)}`, right, y - 46, 9, regular);
  y = Math.min(left, y - 60) - 8;
  rule(page, y);
  y -= 18;

  text(page, "Guest", MARGIN, y, 8, regular, MUTED);
  text(page, "Against bill", 330, y, 8, regular, MUTED);
  y -= 13;
  text(page, note.guest.name, MARGIN, y, 11, bold);
  text(page, `Bill no. ${note.bill.number}`, 330, y, 10, bold);
  y -= 13;
  let guestY = y;
  for (const line of [note.guest.phone, ...wrap(note.guest.address, 260, 9, regular)].filter(Boolean)) { text(page, line, MARGIN, guestY, 9, regular, MUTED); guestY -= 12; }
  text(page, `Dated ${when(note.bill.issuedAt, tz)}`, 330, y, 9, regular, MUTED);
  y -= 12;
  text(page, `Bill total ${rupees(note.bill.totalPaise)}`, 330, y, 9, regular, MUTED);
  if (tax) { y -= 12; text(page, `SAC ${note.sac} (accommodation services)`, 330, y, 9, regular, MUTED); }
  y = Math.min(guestY, y) - 8;
  rule(page, y);
  y -= 18;

  text(page, "Reason", MARGIN, y, 8, regular, MUTED);
  y -= 13;
  for (const line of wrap(note.reason, right - MARGIN, 10, regular)) { text(page, line, MARGIN, y, 10); y -= 13; }
  y -= 6;
  rule(page, y);
  y -= 18;

  const row = (label: string, value: string, strong = false) => {
    text(page, label, 330, y, strong ? 11 : 10, strong ? bold : regular);
    textRight(page, value, right, y, strong ? 11 : 10, strong ? bold : regular);
    y -= strong ? 18 : 14;
  };
  if (tax) {
    row("Taxable value credited", rupees(note.amounts.basePaise));
    row("CGST credited", rupees(note.amounts.cgstPaise));
    row("SGST credited", rupees(note.amounts.sgstPaise));
  }
  rule(page, y + 8);
  y -= 4;
  row("Total credited", rupees(note.amounts.totalPaise), true);
  y -= 14;
  text(page, note.coversAll ? "With this credit note the whole bill is cancelled." : "This credit note cancels part of the bill.", MARGIN, y, 9, regular, MUTED);
  y -= 12;
  text(page, "Amounts are in Indian rupees. This is a computer generated credit note.", MARGIN, y, 8, regular, MUTED);
  text(page, note.number, MARGIN, 24, 8, regular, MUTED);
  return doc.save();
}
