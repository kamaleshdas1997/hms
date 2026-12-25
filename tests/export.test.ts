import { randomUUID } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";
import type { Actor } from "@/server/auth";
import { createBooking } from "@/server/bookings";
import { exportCsv } from "@/server/export";
import { changeExpenses, listCategories } from "@/server/expenses";
import { listBrackets } from "@/server/gst";
import { getReport } from "@/server/reports";
import { createRoomType, createRooms } from "@/server/rooms";
import { money, safeText, toCsv } from "@/shared/csv";
import { admin, createHotel, createSuperUser, type TestHotel } from "./helpers";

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
/** A small reader for the files above: quoted cells with commas, doubled quotes and new lines. */
function parse(csv: string): string[][] {
  const rows: string[][] = [[""]];
  let quoted = false;
  const text = csv.replace(/^\uFEFF/, "");
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!, row = rows[rows.length - 1]!;
    if (quoted) { if (c === '"' && text[i + 1] === '"') { row[row.length - 1] += '"'; i++; } else if (c === '"') quoted = false; else row[row.length - 1] += c; }
    else if (c === '"') quoted = true;
    else if (c === ",") row.push("");
    else if (c === "\r" && text[i + 1] === "\n") { i++; rows.push([""]); }
    else row[row.length - 1] += c;
  }
  return rows.filter((r) => !(r.length === 1 && r[0] === ""));
}

beforeAll(async () => {
  hotel = await createHotel(await createSuperUser(), "Export Hotel");
  owner = await hotel.owner();
  manager = await hotel.manager();
  const { rule } = await listBrackets(owner);
  const type = await createRoomType(owner, { name: "Double" });
  const [room] = await createRooms(owner, [{ number: "101", roomTypeId: type, pricePaise: 200_000, gstBracketId: rule.belowBracketId }]);
  const stayed = await createBooking(owner, { id: randomUUID(), roomId: room!, checkIn: "2027-03-10", checkOut: "2027-03-12", guestName: '=HYPERLINK("http://evil","click")', guestPhone: "1" });
  await admin.query("update hms.bookings set status = 'checked_out' where id = $1", [stayed.id]);
  const cat = (await listCategories(owner))[0]!;
  await changeExpenses(owner, { action: "add_expense", id: randomUUID(), categoryId: cat.id, spentOn: "2027-03-05", amountPaise: 150_050, note: "+cmd, with comma" });
});

describe("exporting", () => {
  it("has the same totals as the screen", async () => {
    const report = await getReport(owner, range);
    const rows = parse((await exportCsv(owner, "report", range)).csv);
    const figure = (label: string) => rows.find((r) => r[0] === label)![1];
    expect(figure("Revenue (before GST)")).toBe(money(report.revenuePaise));
    expect(figure("Net income")).toBe(money(report.netIncomePaise));
    expect(figure("Expenses")).toBe("1500.50");
    expect(figure("Profit (net income less expenses)")).toBe(money(report.profitPaise));
    expect(figure("Booked, not yet stayed (before GST)")).toBe(money(report.bookedNotStayedPaise));
    expect(figure("Pending dues")).toBe(money(report.dues.totalPaise));
    expect(report.revenuePaise).toBe(400_000); // the stay is in the figures, so that the check is not of zeros
    expect(rows.find((r) => r[0] === "By room" && r[1] === "Room")).toBeTruthy();
    expect(rows.find((r) => r[1] === "101" && r[3] === "2")![4]).toBe("4000.00");
  });

  it("makes a GST file and an expenses file for the same range", async () => {
    const gst = (await exportCsv(owner, "gst", range)).csv;
    expect(gst).toContain("not a GST return");
    const expenses = await exportCsv(owner, "expenses", range);
    expect(expenses.filename).toBe("expenses-2027-03-01-to-2027-03-31.csv");
    expect(parse(expenses.csv).find((r) => r[0] === "Total")![2]).toBe("1500.50");
  });

  it("makes anything a spreadsheet could run as a formula safe", async () => {
    const { csv } = await exportCsv(owner, "report", range);
    expect(csv).toContain(`"'=HYPERLINK(""http://evil"",""click"")"`);
    expect(parse(csv).flat().some((cell) => cell.startsWith("="))).toBe(false);
    expect((await exportCsv(owner, "expenses", range)).csv).toContain(`"'+cmd, with comma"`);
  });

  it("is for the owner alone, and every export is in the audit log", async () => {
    await expect(exportCsv(manager, "report", range)).rejects.toThrow();
    await expect(exportCsv(manager, "expenses", range)).rejects.toThrow();
    await expect(exportCsv(owner, "everything", range)).rejects.toThrow("Choose what to export");
    await expect(exportCsv(owner, "report", { from: "2027-04-01", to: "2027-03-01" })).rejects.toThrow();
    const log = (await admin.query("select actor_user_id, after from audit_log where hotel_id = $1 and action = 'report.export' order by created_at", [hotel.id])).rows;
    expect(log.length).toBeGreaterThanOrEqual(4);
    expect(log.every((r) => r.actor_user_id === owner.userId)).toBe(true);
    expect(log.map((r) => r.after.type)).toEqual(expect.arrayContaining(["report", "gst", "expenses"]));
    expect(log[0].after).toMatchObject({ from: "2027-03-01", to: "2027-03-31" });
  });
});
