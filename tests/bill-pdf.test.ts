import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { billPdf, creditNotePdf } from "@/shared/bill-pdf";
import { buildCreditNoteSnapshot, splitCredit } from "@/shared/credit-notes";
import { buildBillSnapshot } from "@/shared/bills";
import { buildNights } from "@/shared/bookings";

const fonts = { regular: readFileSync("public/fonts/DejaVuSans-subset.ttf"), bold: readFileSync("public/fonts/DejaVuSans-Bold-subset.ttf") };
const room = { id: "11111111-1111-4111-8111-111111111111", pricePaise: 200_000, deductions: [] };
const stay = (gstRegistered: boolean, nights = 3) => ({
  status: "checked_out" as const, guestName: "Ravi Kumar", guestPhone: "98765 43210", guestAddress: "12 MG Road, Bengaluru", checkIn: "2027-03-12", checkOut: "2027-03-15",
  nights: buildNights({ room, bracket: { rates: [{ effectiveFrom: "2017-07-01", rateBp: 500 }] }, settings: { gstRegistered, pricesIncludeGst: false }, checkIn: "2027-03-12", checkOut: `2027-03-${12 + nights}` }),
  charges: [{ id: "22222222-2222-4222-8222-222222222222", name: "Late checkout", pricePaise: 50_000, pricesIncludeGst: false, gstRegistered, gstRateBp: 1200 }],
});
const make = (registered: boolean, charged = true, lines = 1) =>
  buildBillSnapshot({
    number: "B-2627-000123", issuedAt: "2027-03-15T06:30:00.000Z",
    hotel: { name: "Hotel Sunrise", address: "1 Main Road", state: "Karnataka", gstin: "29ABCDE1234F1Z5", gstRegistered: registered, timeZone: "Asia/Kolkata" },
    booking: { ...stay(registered), nights: Array.from({ length: lines }, (_, i) => stay(registered).nights.map((n) => ({ ...n, roomId: `${i}1111111-1111-4111-8111-111111111111` }))[0]!).map((n, i) => ({ ...n, date: `2027-03-${12 + i}` })) },
    bill: { gstApplied: charged, gstRemovedReason: "Government guest", gstRemovedByName: "Asha", gstRemovedAt: null }, roomNumber: (id) => id.slice(0, 2),
  });
const text = (pdf: Uint8Array) => {
  const dir = mkdtempSync(join(tmpdir(), "bill-"));
  writeFileSync(join(dir, "bill.pdf"), pdf);
  return execFileSync("pdftotext", ["-layout", join(dir, "bill.pdf"), "-"], { encoding: "utf8" });
};

describe("the bill PDF", () => {
  it("is a real PDF that shows the hotel's GSTIN, guest, SAC, taxable value, CGST, SGST and the ₹ sign", async () => {
    const pdf = await billPdf(make(true), fonts);
    expect(Buffer.from(pdf.slice(0, 5)).toString()).toBe("%PDF-");
    const t = text(pdf);
    expect(t).toContain("TAX INVOICE");
    expect(t).toContain("Hotel Sunrise");
    expect(t).toContain("GSTIN: 29ABCDE1234F1Z5");
    expect(t).toContain("Bill no. B-2627-000123");
    expect(t).toContain("Ravi Kumar");
    expect(t).toContain("12 MG Road, Bengaluru");
    expect(t).toContain("SAC 996311");
    expect(t).toContain("Taxable value");
    expect(t).toContain("CGST");
    expect(t).toContain("SGST");
    expect(t).toContain("₹"); // the rupee sign is drawn, not a box or a question mark
    expect(t).toMatch(/Total\s+₹2,?\d{2},?\d{3}|Total\s+₹[\d,]+/);
    expect(t).toContain("15 Mar 2027"); // the date in the hotel's time zone
  });

  it("matches the issued totals to the rupee", async () => {
    const bill = make(true);
    const t = text(await billPdf(bill, fonts));
    const rupees = (p: number) => `₹${(p / 100).toLocaleString("en-IN", { minimumFractionDigits: p % 100 ? 2 : 0 })}`;
    for (const v of [bill.totals.basePaise, bill.totals.cgstPaise, bill.totals.sgstPaise, bill.totals.totalPaise]) expect(t).toContain(rupees(v));
  });

  it("has no GST fields for a hotel that is not GST registered", async () => {
    const t = text(await billPdf(make(false), fonts));
    expect(t).toContain("BILL");
    expect(t).not.toContain("TAX INVOICE");
    for (const word of ["GSTIN", "SAC", "CGST", "SGST", "Taxable"]) expect(t).not.toContain(word);
    expect(t).toContain("₹");
  });

  it("is a plain bill, without GST, when GST was taken off, and does not show the reason to the guest", async () => {
    const t = text(await billPdf(make(true, false), fonts));
    expect(t).not.toContain("TAX INVOICE");
    expect(t).not.toContain("CGST");
    expect(t).not.toContain("Government guest");
    expect(t).toContain("GSTIN: 29ABCDE1234F1Z5");
  });

  it("goes over to a second page when there are many lines", async () => {
    const t = text(await billPdf(make(true, true, 3), fonts));
    expect(t).toContain("Late checkout");
    const big = make(true);
    big.lines = Array.from({ length: 60 }, (_, i) => ({ ...big.lines[0]!, description: `Room ${i}, night ${i}` }));
    const pdf = await billPdf(big, fonts);
    expect(text(pdf)).toContain("Page 2 of");
  });
});

describe("the credit note PDF", () => {
  const note = (registered: boolean, amount?: number) => {
    const bill = make(registered);
    const split = splitCredit({ totalPaise: bill.totals.totalPaise, gstPaise: bill.totals.gstPaise }, [], amount);
    return buildCreditNoteSnapshot({ number: "CN-2627-000007", issuedAt: "2027-03-16T06:30:00.000Z", bill, reason: "Guest left a day early", amounts: split, coversAll: split.coversAll });
  };
  it("has its own number, points to the bill, gives the reason, and shows what is credited with the ₹ sign", async () => {
    const t = text(await creditNotePdf(note(true), fonts));
    expect(t).toContain("CREDIT NOTE");
    expect(t).toContain("Credit note no. CN-2627-000007");
    expect(t).toContain("Bill no. B-2627-000123");
    expect(t).toContain("Guest left a day early");
    expect(t).toContain("GSTIN: 29ABCDE1234F1Z5");
    for (const word of ["Taxable value credited", "CGST credited", "SGST credited", "Total credited", "₹"]) expect(t).toContain(word);
    expect(t).toContain("the whole bill is cancelled");
  });
  it("says when it is only part of the bill, and has no GST fields for a hotel that is not registered", async () => {
    expect(text(await creditNotePdf(note(true, 100_000), fonts))).toContain("cancels part of the bill");
    const t = text(await creditNotePdf(note(false), fonts));
    for (const word of ["GSTIN", "CGST", "SGST", "Taxable"]) expect(t).not.toContain(word);
    expect(t).toContain("Total credited");
  });
});
