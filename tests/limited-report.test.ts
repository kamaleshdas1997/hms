import { describe, expect, it } from "vitest";
import { buildReport, limitReport } from "@/shared/reports";

const night = (date: string) => ({
  date, roomId: "r1", pricePaise: 200_000, listedPricePaise: 200_000, deductions: [{ name: "Commission", kind: "percent" as const, value: 1000, paise: 20_000 }], gstRateBp: 500, gstRegistered: true, pricesIncludeGst: false,
});

describe("the manager's report", () => {
  const report = buildReport({
    range: { from: "2027-01-01", to: "2027-01-31" },
    bookings: [{ id: "b1", status: "checked_out", guestName: "Ravi", checkIn: "2027-01-10", checkOut: "2027-01-12", nights: [night("2027-01-10"), night("2027-01-11")], charges: [] }],
    payments: [{ id: "p1", bookingId: "b1", kind: "payment", amountPaise: 100_000, method: "cash", paidOn: "2027-01-10", reversesId: null }],
    rooms: [{ id: "r1", number: "101", roomTypeId: "t1", hidden: false }],
    roomTypes: [{ id: "t1", name: "Double" }],
  });
  const limited = limitReport(report);

  it("keeps occupancy, what was collected, what is owed and the stays", () => {
    expect(limited.nightsStayed).toBe(2);
    expect(limited.occupancyBp).toBe(report.occupancyBp);
    expect(limited.received.totalPaise).toBe(100_000);
    expect(limited.received.byMethod.cash).toBe(100_000);
    expect(limited.dues.totalPaise).toBe(report.dues.totalPaise);
    expect(limited.byType).toEqual([{ typeId: "t1", typeName: "Double", nights: 2 }]);
    expect(limited.bookings.map((b) => b.guestName)).toEqual(["Ravi"]);
  });

  it("has no revenue, deductions, income, GST or profit anywhere in it", () => {
    const text = JSON.stringify(limited).toLowerCase();
    for (const word of ["revenue", "deduction", "netincome", "gst", "profit", "expense"]) expect(text, word).not.toContain(word);
    // The full report does have them, so the check above would notice if one slipped in.
    expect(JSON.stringify(report).toLowerCase()).toContain("revenue");
  });
});
