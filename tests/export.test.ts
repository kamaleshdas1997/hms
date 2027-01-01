import { randomUUID } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";
import type { Actor } from "@/server/auth";
import { createBooking } from "@/server/bookings";
import ExcelJS from "exceljs";
import { exportReport } from "@/server/export";
import { changeExpenses, listCategories } from "@/server/expenses";
import { getReport } from "@/server/reports";
import { createRoomType, createRooms } from "@/server/rooms";
import { money, safeText, toCsv } from "@/shared/csv";
import { rowsToXlsx } from "@/server/xlsx";
import { admin, createHotel, createSuperUser, type TestHotel, inHotel } from "./helpers";

describe("making text safe for a spreadsheet", () => {
  it.each(["=1+1", "+91 98765", "-5", "@SUM(A1)", "\tcmd", "\rcmd", "=HYPERLINK(\"http://x\",\"y\")"])("puts an apostrophe before %j", (text) => {
    expect(safeText(text)).toBe(`'${text}`);
  });
  it("leaves ordinary text, including Indian names and ₹, as it is", () => {
    for (const text of ["Anita Sharma", "அருண் குமார்", "राहुल वर्मा", "₹1,500 paid", "Room 101", "a=b", ""]) expect(safeText(text)).toBe(text);
  });
});

describe("the CSV file", () => {
  it("starts with a byte-order mark, ends rows with CRLF, and quotes commas, quotes and new lines", () => {
    const csv = toCsv([["Name", "Note"], ["Rao, K", 'said "hi"'], ["Line\nbreak", "ok"]]);
    expect(csv.startsWith("\uFEFF")).toBe(true);
    expect(csv).toBe('\uFEFFName,Note\r\n"Rao, K","said ""hi"""\r\n"Line\nbreak",ok\r\n');
  });
  it("writes amounts as plain numbers with two decimals, and does not change negative ones", () => {
    expect(money(250_050)).toBe("2500.50");
    expect(money(-120_000)).toBe("-1200.00");
    expect(money(5)).toBe("0.05");
    expect(money(-5)).toBe("-0.05");
    expect(toCsv([[{ amount: -120_000 }, { count: 3 }, "=1+1"]])).toBe("\uFEFF-1200.00,3,'=1+1\r\n");
  });
  it("encodes ₹ and Indian names as UTF-8", () => {
    const bytes = Buffer.from(toCsv([["Amount (₹)", "அருண்"]]), "utf8");
    expect([...bytes.subarray(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
    expect(bytes.toString("utf8")).toContain("Amount (₹),அருண்");
  });
});

let hotel: TestHotel;
let owner: Actor;
let manager: Actor;
const range = { from: "2027-03-01", to: "2027-03-31" };
/** What an Excel file holds, row by row: text as text, amounts and counts as numbers, empty cells as "". */
async function sheetOf(bytes: Uint8Array): Promise<(string | number)[][]> {
  const book = new ExcelJS.Workbook();
  await book.xlsx.load(bytes as unknown as ArrayBuffer);
  const sheet = book.worksheets[0]!;
  const rows: (string | number)[][] = [];
  sheet.eachRow({ includeEmpty: true }, (row) => {
    const values = (row.values as unknown[]).slice(1).map((v) => (typeof v === "number" ? v : v == null ? "" : String(v)));
    while (values.length && values[values.length - 1] === "") values.pop();
    rows.push(values);
  });
  return rows.filter((r) => r.length > 0);
}

beforeAll(async () => {
  hotel = await createHotel(await createSuperUser(), "Export Hotel");
  owner = await hotel.owner();
  manager = await hotel.manager();
  const type = await createRoomType(owner, { name: "Double" });
  const [room] = await createRooms(owner, [{ number: "101", roomTypeId: type, pricePaise: 200_000, gstRateBp: 500 }]);
  const stayed = await createBooking(owner, { id: randomUUID(), roomId: room!, checkIn: "2027-03-10", checkOut: "2027-03-12", guestName: '=HYPERLINK("http://evil","click")', guestPhone: "1" });
  await inHotel(hotel).query("update bookings set status = 'checked_out' where id = $1", [stayed.id]);
  const cat = (await listCategories(owner))[0]!;
  await changeExpenses(owner, { action: "add_expense", id: randomUUID(), categoryId: cat.id, spentOn: "2027-03-05", amountPaise: 150_050, note: "+cmd, with comma" });
});

describe("exporting to Excel", () => {
  it("has the same totals as the screen, as numbers that can be added up", async () => {
    const report = await getReport(owner, range);
    const file = await exportReport(owner, "report", range);
    expect(file.filename).toBe("income-2027-03-01-to-2027-03-31.xlsx");
    expect(Buffer.from(file.bytes.subarray(0, 2)).toString()).toBe("PK"); // an .xlsx is a zip file
    const rows = await sheetOf(file.bytes);
    const figure = (label: string) => rows.find((r) => r[0] === label)![1];
    expect(figure("Revenue (before GST)")).toBe(report.revenuePaise / 100);
    expect(figure("Net income")).toBe(report.netIncomePaise / 100);
    expect(figure("Expenses")).toBe(1500.5);
    expect(figure("Profit (net income less expenses)")).toBe(report.profitPaise / 100);
    expect(figure("Booked, not yet stayed (before GST)")).toBe(report.bookedNotStayedPaise / 100);
    expect(figure("Pending dues")).toBe(report.dues.totalPaise / 100);
    expect(report.revenuePaise).toBe(400_000); // the stay is in the figures, so that the check is not of zeros
    expect(rows.find((r) => r[0] === "By room" && r[1] === "Room")).toBeTruthy();
    expect(rows.find((r) => r[1] === "101" && r[3] === 2)![4]).toBe(4000);
  });

  it("makes a GST file and an expenses file for the same range", async () => {
    const gst = await sheetOf((await exportReport(owner, "gst", range)).bytes);
    expect(gst.flat().some((c) => typeof c === "string" && c.includes("not a GST return"))).toBe(true);
    const expenses = await exportReport(owner, "expenses", range);
    expect(expenses.filename).toBe("expenses-2027-03-01-to-2027-03-31.xlsx");
    expect((await sheetOf(expenses.bytes)).find((r) => r[0] === "Total")![2]).toBe(1500.5);
  });

  it("keeps what a guest was called as text, never a formula", async () => {
    const book = new ExcelJS.Workbook();
    await book.xlsx.load((await exportReport(owner, "report", range)).bytes as unknown as ArrayBuffer);
    const cells: ExcelJS.Cell[] = [];
    book.worksheets[0]!.eachRow((row) => row.eachCell((cell) => cells.push(cell)));
    const named = cells.find((c) => typeof c.value === "string" && c.value.includes("HYPERLINK"))!;
    expect(named.type).toBe(ExcelJS.ValueType.String); // a string cell, not a formula and not a link
    expect(cells.some((c) => c.type === ExcelJS.ValueType.Formula)).toBe(false);
  });

  it("writes rupees with two decimals, headings in bold and a sheet named for what it is", async () => {
    const bytes = await rowsToXlsx([[{ head: "Title" }], [{ head: "Figure" }, { head: "Amount (₹)" }], ["Revenue", { amount: 250_050 }], ["Rooms", { count: 3 }], ["Note", "=1+1"]], "Income report", { creator: "Test" });
    const book = new ExcelJS.Workbook();
    await book.xlsx.load(bytes as unknown as ArrayBuffer);
    const sheet = book.getWorksheet("Income report")!;
    expect(sheet.getCell("B3").value).toBe(2500.5);
    expect(sheet.getCell("B3").numFmt).toContain("0.00");
    expect(sheet.getCell("A2").font?.bold).toBe(true);
    expect(sheet.getCell("B4").value).toBe(3);
    expect(sheet.getCell("B5").value).toBe("=1+1");
    expect(sheet.getCell("B5").type).toBe(ExcelJS.ValueType.String);
  });

  it("is for the owner alone, and every export is in the audit log", async () => {
    await expect(exportReport(manager, "report", range)).rejects.toThrow();
    await expect(exportReport(manager, "expenses", range)).rejects.toThrow();
    await expect(exportReport(owner, "everything", range)).rejects.toThrow("Choose what to export");
    await expect(exportReport(owner, "report", { from: "2027-04-01", to: "2027-03-01" })).rejects.toThrow();
    const log = (await admin.query("select actor_user_id, after from audit_log where hotel_id = $1 and action = 'report.export' order by created_at", [hotel.id])).rows;
    expect(log.length).toBeGreaterThanOrEqual(4);
    expect(log.every((r) => r.actor_user_id === owner.userId)).toBe(true);
    expect(log.map((r) => r.after.type)).toEqual(expect.arrayContaining(["report", "gst", "expenses"]));
    expect(log[0].after).toMatchObject({ from: "2027-03-01", to: "2027-03-31", format: "xlsx" });
  });
});
