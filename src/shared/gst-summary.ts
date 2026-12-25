import type { BillLine } from "./bills";
import type { Paise } from "./money";
import { dayOf, type Day } from "./offline";
import type { Range } from "./reports";

/** What the summary needs of an issued bill. */
export interface SummaryBill {
  id: string;
  number: string;
  series: string;
  fy: string;
  seq: number;
  issuedAt: string;
  issuedByName: string;
  deviceName: string;
  status: string;
  /** From the frozen bill: whether GST was charged, who took it off and why, the lines and the totals. */
  gstCharged: boolean;
  gstRemoval: { reason: string; byName: string; at: string | null } | null;
  guestName: string;
  lines: Pick<BillLine, "gstRateBp" | "basePaise" | "gstPaise">[];
  basePaise: Paise;
  gstPaise: Paise;
  totalPaise: Paise;
}

export interface SummaryCreditNote {
  id: string;
  number: string;
  issuedAt: string;
  reason: string;
  billNumber: string;
  /** The rates of the bill it credits, so the note can be taken off the right rates. */
  billLines: Pick<BillLine, "gstRateBp" | "basePaise">[];
  basePaise: Paise;
  cgstPaise: Paise;
  sgstPaise: Paise;
  totalPaise: Paise;
}

export interface GstInput {
  range: Range;
  timeZone: string;
  /** Issued (and cancelled) bills with their numbers. Only those issued in the period are counted. */
  bills: SummaryBill[];
  creditNotes: SummaryCreditNote[];
  /** Every number issued so far in the same series and year, so a missing number can be seen. */
  knownSeqs: { series: string; fy: string; seq: number }[];
}

export interface RateRow { rateBp: number; taxablePaise: Paise; cgstPaise: Paise; sgstPaise: Paise }
export interface GstTotals { taxablePaise: Paise; cgstPaise: Paise; sgstPaise: Paise; gstPaise: Paise }

export interface SeriesGroup {
  series: string;
  fy: string;
  deviceNames: string[];
  bills: { number: string; seq: number; issuedOn: Day; totalPaise: Paise; cancelled: boolean; late: boolean }[];
  /** Numbers between the first and last of the period that are not on the server. */
  missing: string[];
}

export interface GstSummary {
  range: Range;
  /** Before credit notes, by rate. */
  billed: RateRow[];
  billedTotal: GstTotals;
  /** Credit notes made in the period, by rate. */
  credited: RateRow[];
  creditedTotal: GstTotals;
  /** Billed less credited. */
  net: RateRow[];
  netTotal: GstTotals;
  billCount: number;
  /** The bills' own totals, added up, for checking the table against them. */
  billsBasePaise: Paise;
  billsGstPaise: Paise;
  matchesBills: boolean;
  creditNotes: { number: string; billNumber: string; issuedOn: Day; reason: string; totalPaise: Paise; gstPaise: Paise }[];
  gstRemoved: { number: string; issuedOn: Day; guestName: string; totalPaise: Paise; reason: string; byName: string }[];
  series: SeriesGroup[];
  /** Always shown with the figures. */
  notice: string;
}

export const GST_SUMMARY_NOTICE =
  "This is a summary of the bills and credit notes made in the app. It is not a GST return and nothing is filed from it. Check it with your accountant before filing.";

const split = (gst: Paise) => ({ cgstPaise: Math.floor(gst / 2), sgstPaise: gst - Math.floor(gst / 2) });
const empty = (): GstTotals => ({ taxablePaise: 0, cgstPaise: 0, sgstPaise: 0, gstPaise: 0 });

function rows(byRate: Map<number, { taxable: Paise; cgst: Paise; sgst: Paise }>): RateRow[] {
  return [...byRate.entries()].sort((a, b) => a[0] - b[0]).map(([rateBp, v]) => ({ rateBp, taxablePaise: v.taxable, cgstPaise: v.cgst, sgstPaise: v.sgst }));
}
function totalOf(list: RateRow[]): GstTotals {
  const t = empty();
  for (const r of list) { t.taxablePaise += r.taxablePaise; t.cgstPaise += r.cgstPaise; t.sgstPaise += r.sgstPaise; }
  t.gstPaise = t.cgstPaise + t.sgstPaise;
  return t;
}

/** Shares `amount` among `weights` in proportion, so that the shares add up to exactly `amount`. */
export function share(amount: Paise, weights: number[]): Paise[] {
  const sum = weights.reduce((a, b) => a + b, 0);
  if (weights.length === 0) return [];
  if (sum <= 0) return weights.map((_, i) => (i === 0 ? amount : 0));
  const exact = weights.map((w) => (amount * w) / sum);
  const out = exact.map(Math.floor);
  let left = amount - out.reduce((a, b) => a + b, 0);
  const order = exact.map((e, i) => ({ i, rest: e - Math.floor(e) })).sort((a, b) => b.rest - a.rest || a.i - b.i);
  for (const { i } of order) { if (left <= 0) break; out[i]! += 1; left -= 1; }
  return out;
}

export function buildGstSummary(input: GstInput): GstSummary {
  const { range, timeZone } = input;
  const dayOfIso = (iso: string) => dayOf(new Date(iso), timeZone);
  const inPeriod = (iso: string) => { const d = dayOfIso(iso); return d >= range.from && d <= range.to; };
  const bills = input.bills.filter((b) => inPeriod(b.issuedAt)).sort((a, b) => a.number.localeCompare(b.number));

  // Billed, by rate. A bill without GST is shown at 0%.
  const billed = new Map<number, { taxable: Paise; cgst: Paise; sgst: Paise }>();
  const slot = (m: typeof billed, rate: number) => { let s = m.get(rate); if (!s) { s = { taxable: 0, cgst: 0, sgst: 0 }; m.set(rate, s); } return s; };
  for (const b of bills) {
    for (const l of b.lines) {
      const s = slot(billed, b.gstCharged ? l.gstRateBp : 0);
      s.taxable += l.basePaise;
      if (b.gstCharged) { const g = split(l.gstPaise); s.cgst += g.cgstPaise; s.sgst += g.sgstPaise; }
    }
  }

  // Credit notes, taken off the rates of the bill they credit.
  const credited = new Map<number, { taxable: Paise; cgst: Paise; sgst: Paise }>();
  const notes = input.creditNotes.filter((n) => inPeriod(n.issuedAt)).sort((a, b) => a.number.localeCompare(b.number));
  for (const n of notes) {
    const rates = [...new Set(n.billLines.map((l) => l.gstRateBp))].sort((a, b) => a - b);
    const weights = rates.map((r) => n.billLines.filter((l) => l.gstRateBp === r).reduce((s, l) => s + l.basePaise, 0));
    const base = share(n.basePaise, weights), cgst = share(n.cgstPaise, weights), sgst = share(n.sgstPaise, weights);
    rates.forEach((r, i) => { const s = slot(credited, n.cgstPaise + n.sgstPaise > 0 ? r : 0); s.taxable += base[i]!; s.cgst += cgst[i]!; s.sgst += sgst[i]!; });
  }

  const net = new Map<number, { taxable: Paise; cgst: Paise; sgst: Paise }>();
  for (const [rate, v] of billed) { const s = slot(net, rate); s.taxable += v.taxable; s.cgst += v.cgst; s.sgst += v.sgst; }
  for (const [rate, v] of credited) { const s = slot(net, rate); s.taxable -= v.taxable; s.cgst -= v.cgst; s.sgst -= v.sgst; }

  const billedRows = rows(billed), creditedRows = rows(credited), netRows = rows(net);
  const billedTotal = totalOf(billedRows);
  const billsBasePaise = bills.reduce((s, b) => s + b.basePaise, 0);
  const billsGstPaise = bills.reduce((s, b) => s + b.gstPaise, 0);

  // Series: one group per device series and year, with the numbers that are not there and those made out of order.
  const known = new Map<string, Set<number>>();
  for (const k of input.knownSeqs) { const key = `${k.series}|${k.fy}`; (known.get(key) ?? known.set(key, new Set()).get(key)!).add(k.seq); }
  const groups = new Map<string, SummaryBill[]>();
  for (const b of bills) (groups.get(`${b.series}|${b.fy}`) ?? groups.set(`${b.series}|${b.fy}`, []).get(`${b.series}|${b.fy}`)!).push(b);
  const series: SeriesGroup[] = [...groups.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([key, list]) => {
    const [name = "", fy = ""] = key.split("|");
    list.sort((a, b) => a.seq - b.seq);
    const seen = known.get(key) ?? new Set<number>();
    const pad = (n: number) => `${name}-${fy}-${String(n).padStart(6, "0")}`;
    const missing: string[] = [];
    for (let n = list[0]!.seq; n <= list[list.length - 1]!.seq; n++) if (!seen.has(n) && !list.some((b) => b.seq === n)) missing.push(pad(n));
    // A number is late when it was made before the number just under it: the clock or the order went wrong.
    const out = list.map((b, i) => ({
      number: b.number, seq: b.seq, issuedOn: dayOfIso(b.issuedAt), totalPaise: b.totalPaise, cancelled: b.status === "cancelled",
      late: i > 0 && Date.parse(b.issuedAt) < Date.parse(list[i - 1]!.issuedAt),
    }));
    return { series: name, fy, deviceNames: [...new Set(list.map((b) => b.deviceName).filter(Boolean))], bills: out, missing };
  });

  return {
    range,
    billed: billedRows, billedTotal,
    credited: creditedRows, creditedTotal: totalOf(creditedRows),
    net: netRows, netTotal: totalOf(netRows),
    billCount: bills.length,
    billsBasePaise, billsGstPaise,
    matchesBills: billedTotal.taxablePaise === billsBasePaise && billedTotal.gstPaise === billsGstPaise,
    creditNotes: notes.map((n) => ({ number: n.number, billNumber: n.billNumber, issuedOn: dayOfIso(n.issuedAt), reason: n.reason, totalPaise: n.totalPaise, gstPaise: n.cgstPaise + n.sgstPaise })),
    gstRemoved: bills.filter((b) => b.gstRemoval).map((b) => ({ number: b.number, issuedOn: dayOfIso(b.issuedAt), guestName: b.guestName, totalPaise: b.totalPaise, reason: b.gstRemoval!.reason, byName: b.gstRemoval!.byName })),
    series,
    notice: GST_SUMMARY_NOTICE,
  };
}
