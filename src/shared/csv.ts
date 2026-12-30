import { FOREIGN_FIELDS } from "./foreign-guest";
import type { Paise } from "./money";
import { METHOD_LABEL } from "./payments";
import type { ReportData } from "./reports";
import type { GstSummary } from "./gst-summary";
import type { ExpenseRecord, ExpenseSummary } from "./expenses";

/**
 * Makes a piece of text safe to open in a spreadsheet. Excel and Sheets run a cell that starts with = + - @ (or a tab or
 * carriage return) as a formula, so a guest called "=HYPERLINK(...)" could do harm. Such text gets a leading apostrophe,
 * which the spreadsheet hides and does not run. Amounts are written by `money` below and are never changed this way.
 */
export function safeText(value: string): string {
  return /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
}

const quote = (cell: string) => (/[",\r\n]/.test(cell) ? `"${cell.replace(/"/g, '""')}"` : cell);

/** An amount in rupees with two decimals, such as 2500.50 or -1200.00, so that a spreadsheet can add it up. */
export const money = (paise: Paise): string => `${paise < 0 ? "-" : ""}${Math.floor(Math.abs(paise) / 100)}.${String(Math.abs(paise) % 100).padStart(2, "0")}`;

/** A cell: text is made safe, a number is written as it is. */
export type Cell = string | { head: string } | { amount: Paise } | { count: number };
const cell = (c: Cell): string => (typeof c === "string" ? quote(safeText(c)) : "head" in c ? quote(safeText(c.head)) : "amount" in c ? money(c.amount) : String(c.count));

/** The file: rows ended by CRLF, a byte-order mark first so that Excel reads ₹ and Indian names as UTF-8. */
export function toCsv(rows: Cell[][]): string {
  return `\uFEFF${rows.map((r) => r.map(cell).join(",")).join("\r\n")}\r\n`;
}

const T = (text: string): Cell => text;
/** A heading: plain text in a CSV file, bold in an Excel file. */
const H = (text: string): Cell => ({ head: text });
const A = (amount: Paise): Cell => ({ amount });
const N = (count: number): Cell => ({ count });
const pct = (bp: number | null) => (bp === null ? "" : (bp / 100).toFixed(2));
const rate = (bp: number) => (bp === 0 ? "No GST" : `${bp / 100}%`);

export function reportCsv(report: ReportData & { expenses?: ExpenseSummary; profitPaise?: Paise }, hotelName: string): string {
  return toCsv(reportRows(report, hotelName));
}

/** The rows of the income report, for a CSV or an Excel file. */
export function reportRows(report: ReportData & { expenses?: ExpenseSummary; profitPaise?: Paise }, hotelName: string): Cell[][] {
  const { from, to } = report.range;
  const rows: Cell[][] = [
    [H(`${hotelName}: income report`)], [T("From"), T(from), T("To"), T(to)], [],
    [H("Figure"), H("Amount (₹)")],
    [T("Revenue (before GST)"), A(report.revenuePaise)],
    [T("Deductions"), A(report.deductionsPaise)],
    [T("Net income"), A(report.netIncomePaise)],
    ...(report.expenses ? [[T("Expenses"), A(report.expenses.totalPaise)], [T("Profit (net income less expenses)"), A(report.profitPaise ?? report.netIncomePaise - report.expenses.totalPaise)]] : []),
    [T("GST collected (not income)"), A(report.gstPaise)],
    [T("Booked, not yet stayed (before GST)"), A(report.bookedNotStayedPaise)],
    [T("Nights stayed"), N(report.nightsStayed)],
    [T("Nights that could be sold"), N(report.nightsAvailable)],
    [T("Occupancy (%)"), T(pct(report.occupancyBp))],
    [T("Money received"), A(report.received.totalPaise)],
    ...(["cash", "upi", "card"] as const).map((m): Cell[] => [T(`  ${METHOD_LABEL[m]}`), A(report.received.byMethod[m])]),
    [T("Pending dues"), A(report.dues.totalPaise)],
    [],
    [H("By room"), H("Room"), H("Room type"), H("Nights"), H("Revenue (₹)"), H("Deductions (₹)"), H("Net income (₹)"), H("GST (₹)")],
    ...report.byRoom.map((r): Cell[] => [T(""), T(r.number), T(r.typeName), N(r.nights), A(r.revenuePaise), A(r.deductionsPaise), A(r.netIncomePaise), A(r.gstPaise)]),
    [],
    [H("By room type"), H("Room type"), H(""), H("Nights"), H("Revenue (₹)"), H("Deductions (₹)"), H("Net income (₹)"), H("GST (₹)")],
    ...report.byType.map((t): Cell[] => [T(""), T(t.typeName), T(""), N(t.nights), A(t.revenuePaise), A(t.deductionsPaise), A(t.netIncomePaise), A(t.gstPaise)]),
    [],
    [H("Bookings behind the figures"), H("Guest"), H("Check-in"), H("Check-out"), H("Status"), H("Nights"), H("Revenue (₹)"), H("Net income (₹)"), H("Still due (₹)")],
    ...report.bookings.map((b): Cell[] => [T(""), T(b.guestName), T(b.checkIn), T(b.checkOut), T(b.status), N(b.nights), A(b.revenuePaise), A(b.netIncomePaise), A(b.duePaise)]),
    [],
    [H("Money received"), H("Date"), H("Guest"), H("Kind"), H("Method"), H("Amount (₹)")],
    ...report.received.lines.map((l): Cell[] => [T(""), T(l.paidOn), T(l.guestName), T(l.kind), T(METHOD_LABEL[l.method]), A(l.effectPaise)]),
  ];
  return rows;
}

export function gstCsv(s: GstSummary, hotelName: string): string {
  return toCsv(gstRows(s, hotelName));
}

/** The rows of the GST summary, for a CSV or an Excel file. */
export function gstRows(s: GstSummary, hotelName: string): Cell[][] {
  const table = (title: string, rows: GstSummary["billed"], total: GstSummary["billedTotal"]): Cell[][] => [
    [H(title)], [H("GST rate"), H("Taxable value (₹)"), H("CGST (₹)"), H("SGST (₹)"), H("GST (₹)")],
    ...rows.map((r): Cell[] => [T(rate(r.rateBp)), A(r.taxablePaise), A(r.cgstPaise), A(r.sgstPaise), A(r.cgstPaise + r.sgstPaise)]),
    [T("Total"), A(total.taxablePaise), A(total.cgstPaise), A(total.sgstPaise), A(total.gstPaise)], [],
  ];
  return [
    [H(`${hotelName}: GST summary`)], [T("From"), T(s.range.from), T("To"), T(s.range.to)], [T(s.notice)], [T("Bills issued"), N(s.billCount)], [],
    ...table("Billed", s.billed, s.billedTotal),
    ...table("Credit notes taken off", s.credited, s.creditedTotal),
    ...table("Net: billed less credit notes", s.net, s.netTotal),
    [H("Credit notes"), H("Number"), H("Bill"), H("Date"), H("Total (₹)"), H("GST (₹)"), H("Reason")],
    ...s.creditNotes.map((n): Cell[] => [T(""), T(n.number), T(n.billNumber), T(n.issuedOn), A(n.totalPaise), A(n.gstPaise), T(n.reason)]),
    [],
    [H("Bills with GST taken off"), H("Number"), H("Date"), H("Guest"), H("Total (₹)"), H("Taken off by"), H("Reason")],
    ...s.gstRemoved.map((b): Cell[] => [T(""), T(b.number), T(b.issuedOn), T(b.guestName), A(b.totalPaise), T(b.byName), T(b.reason)]),
    [],
    [H("Bills by device series"), H("Series"), H("Year"), H("Number"), H("Date"), H("Total (₹)"), H("Note")],
    ...s.series.flatMap((g) => [
      ...g.bills.map((b): Cell[] => [T(""), T(g.series), T(g.fy), T(b.number), T(b.issuedOn), A(b.totalPaise), T([b.cancelled ? "cancelled by credit note" : "", b.late ? "made out of order" : ""].filter(Boolean).join("; "))]),
      ...g.missing.map((m): Cell[] => [T(""), T(g.series), T(g.fy), T(m), T(""), T(""), T("not found on the server")]),
    ]),
  ];
}

export function expensesCsv(list: ExpenseRecord[], range: { from: string; to: string }, hotelName: string): string {
  return toCsv(expensesRows(list, range, hotelName));
}

/** The rows of the expenses list, for a CSV or an Excel file. */
export function expensesRows(list: ExpenseRecord[], range: { from: string; to: string }, hotelName: string): Cell[][] {
  const shown = list.filter((e) => !e.hidden);
  return [
    [H(`${hotelName}: expenses`)], [T("From"), T(range.from), T("To"), T(range.to)], [],
    [H("Date"), H("Category"), H("Amount (₹)"), H("Note")],
    ...shown.map((e): Cell[] => [T(e.spentOn), T(e.categoryName), A(e.amountPaise), T(e.note)]),
    [T("Total"), T(""), A(shown.reduce((s, e) => s + e.amountPaise, 0)), T("")],
  ];
}

export interface FormCRow {
  name: string; nationality: string; phone: string; roomNumbers: string; checkIn: string; checkOut: string;
  details: Record<string, string>;
}

/** Foreign guests and their passport and visa details, one row per guest and stay, for filling in Form C. */
export function formCCsv(rows: FormCRow[], hotelName: string, range: { from: string; to: string } | null, notice: string): string {
  const head: Cell[][] = [
    [`Details for Form C: ${hotelName}`],
    [range ? `Stays from ${range.from} to ${range.to}` : "One guest"],
    [notice],
    [],
  ];
  const keys = FOREIGN_FIELDS.map((f) => f.key);
  const columns: Cell[] = ["Name", "Nationality", "Phone", "Room", "Check-in", "Checkout", ...FOREIGN_FIELDS.map((f) => f.label)];
  const body = rows.map((r): Cell[] => [r.name, r.nationality, r.phone, r.roomNumbers, r.checkIn, r.checkOut, ...keys.map((k) => r.details[k] ?? "")]);
  return toCsv([...head, columns, ...body]);
}
