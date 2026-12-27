import { describe, expect, it } from "vitest";
import { breakdown, parsePercentBp, parseRupees, percentOf, rupees, usualGstRateBp, type PriceInput } from "@/shared/money";

const input = (over: Partial<PriceInput> = {}): PriceInput => ({
  pricePaise: 200_000, pricesIncludeGst: false, gstRateBp: 500, gstRegistered: true, ...over,
});

describe("price and GST", () => {
  it("gives the plan's example: ₹2,000 at 5% with a 10% deduction", () => {
    expect(breakdown(input({ deduction: { kind: "percent", bp: 1000 } }))).toEqual({
      basePaise: 200_000, gstPaise: 10_000, cgstPaise: 5_000, sgstPaise: 5_000,
      totalPaise: 210_000, deductionPaise: 20_000, netIncomePaise: 180_000,
    });
  });

  it("works when the quoted price includes GST, and the guest still pays the quoted price", () => {
    const result = breakdown(input({ pricePaise: 210_000, pricesIncludeGst: true }));
    expect(result).toMatchObject({ basePaise: 200_000, gstPaise: 10_000, totalPaise: 210_000, netIncomePaise: 200_000 });
    const odd = breakdown(input({ pricePaise: 100_001, pricesIncludeGst: true, gstRateBp: 1800 }));
    expect(odd.basePaise + odd.gstPaise).toBe(100_001); // never a paisa lost
    expect(odd.cgstPaise + odd.sgstPaise).toBe(odd.gstPaise);
  });

  it("takes a percentage deduction from the price before GST, in both modes", () => {
    const before = breakdown(input({ deduction: { kind: "percent", bp: 1000 } }));
    const including = breakdown(input({ pricePaise: 210_000, pricesIncludeGst: true, deduction: { kind: "percent", bp: 1000 } }));
    expect(before.deductionPaise).toBe(20_000);
    expect(including.deductionPaise).toBe(20_000);
  });

  it("never counts GST as income, and never takes more than the price", () => {
    expect(breakdown(input()).netIncomePaise).toBe(200_000);
    const fixed = breakdown(input({ deduction: { kind: "fixed", paise: 50_000 } }));
    expect(fixed).toMatchObject({ deductionPaise: 50_000, netIncomePaise: 150_000, totalPaise: 210_000 });
    expect(breakdown(input({ deduction: { kind: "fixed", paise: 999_999 } })).netIncomePaise).toBe(0);
    expect(breakdown(input({ deduction: { kind: "percent", bp: 15_000 } })).deductionPaise).toBe(200_000);
  });

  it("gives zero GST to a hotel that is not GST registered, whatever the setting", () => {
    for (const pricesIncludeGst of [false, true]) {
      expect(breakdown(input({ gstRegistered: false, pricesIncludeGst, gstRateBp: 1800 }))).toMatchObject({
        basePaise: 200_000, gstPaise: 0, cgstPaise: 0, sgstPaise: 0, totalPaise: 200_000,
      });
    }
  });

  it("handles zero and a 0% rate", () => {
    expect(breakdown(input({ pricePaise: 0 }))).toMatchObject({ basePaise: 0, gstPaise: 0, totalPaise: 0, netIncomePaise: 0 });
    expect(breakdown(input({ gstRateBp: 0 }))).toMatchObject({ gstPaise: 0, totalPaise: 200_000 });
  });

  it("rounds to the nearest paisa, half up, once per amount", () => {
    expect(percentOf(1, 5000)).toBe(1); // 0.5 rounds up
    expect(percentOf(1, 4999)).toBe(0);
    expect(percentOf(3, 5000)).toBe(2); // 1.5 rounds up
    expect(percentOf(10_001, 500)).toBe(500); // 500.05
    expect(percentOf(10_010, 500)).toBe(501); // 500.5
    const odd = breakdown(input({ pricePaise: 10_010 })); // GST 501: an odd paisa
    expect([odd.cgstPaise, odd.sgstPaise]).toEqual([250, 251]);
  });

  it("is exact for large amounts, where floating point would drift", () => {
    expect(percentOf(9_007_199_254_740, 1800)).toBe(1_621_295_865_853); // 18% of 9,007,199,254,740: 1,621,295,865,853.2
    expect(breakdown(input({ pricePaise: 123_456_789_012 })).gstPaise).toBe(6_172_839_451);
  });

  it("refuses amounts that are not whole paise", () => {
    expect(() => breakdown(input({ pricePaise: 100.5 }))).toThrow(RangeError);
    expect(() => breakdown(input({ pricePaise: -1 }))).toThrow(RangeError);
    expect(() => percentOf(1, 0.5)).toThrow(RangeError);
  });
});

describe("the usual GST rate", () => {
  it("is 5% up to and including ₹7,500, and 18% above", () => {
    expect([0, 750_000, 750_001, 1_000_000].map(usualGstRateBp)).toEqual([500, 500, 1800, 1800]);
  });
});

describe("showing money", () => {
  it("shows rupees, with paise only when there are some", () => {
    expect(rupees(210_000)).toBe("₹2,100");
    expect(rupees(210_050)).toBe("₹2,100.50");
    expect(rupees(12_345_600)).toBe("₹1,23,456");
  });
});

describe("reading what people type", () => {
  it("turns rupees into whole paise without floating point", () => {
    expect(parseRupees("2000")).toBe(200_000);
    expect(parseRupees("₹1,250.5")).toBe(125_050);
    expect(parseRupees("19.99")).toBe(1_999);
    expect(parseRupees("0.07")).toBe(7);
    for (const bad of ["", "abc", "1.234", "-5", "1e3"]) expect(parseRupees(bad)).toBeNull();
  });
  it("turns percentages into basis points", () => {
    expect(parsePercentBp("5")).toBe(500);
    expect(parsePercentBp("12.5%")).toBe(1250);
    expect(parsePercentBp("18.00")).toBe(1800);
    for (const bad of ["", "x", "1.234", "-1"]) expect(parsePercentBp(bad)).toBeNull();
  });
});
