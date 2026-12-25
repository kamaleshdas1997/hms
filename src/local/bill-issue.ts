import { clockProblem, financialYear, formatBillNumber } from "@/shared/bill-number";
import { buildBillSnapshot, type BillRecord } from "@/shared/bills";
import type { BookingRecord } from "@/shared/bookings";
import type { HotelProfile } from "@/shared/hotel-profile";
import { dayOf, type Snapshot } from "@/shared/offline";
import type { LocalDb } from "./db";
import { Store } from "./store";

export type IssueResult =
  | { ok: true; number: string; bill: BillRecord }
  | { ok: false; reason: "no_series" | "clock" | "exhausted" | "not_draft"; message: string };

const counterKey = "billCounter";
type Counters = Record<string, number>;

/**
 * Issues a bill on this device, with or without the internet. It takes the next number of this device's own series
 * (so no other device can ever use it), freezes what the bill says, and makes the bill final. The counter and the
 * bill are written in one step, so a crash never loses a number or uses one twice.
 * A device clock that looks wrong is refused unless the person confirms with `force`.
 */
export async function issueBillOnDevice(
  db: LocalDb,
  args: { bill: BillRecord; booking: BookingRecord; rooms: { id: string; number: string }[]; force?: boolean; now?: Date },
): Promise<IssueResult> {
  const now = args.now ?? new Date();
  const store = new Store(db, () => now);
  return db.transaction("rw", [db.meta, db.bills, db.outbox], async (): Promise<IssueResult> => {
    const current = (await db.bills.get(args.bill.id)) as unknown as BillRecord | undefined;
    if (!current || current.status !== "draft") return { ok: false, reason: "not_draft", message: "Only a draft bill can be issued." };
    const settings = ((await db.meta.get("settings"))?.value ?? []) as Snapshot["settings"];
    const series = settings.find((s) => s.key === "billSeries")?.value as string | null | undefined;
    if (!series) return { ok: false, reason: "no_series", message: "This device has no bill number series yet. Connect to the internet once, wait for it to sync, and try again." };
    const profile = settings.find((s) => s.key === "profile")?.value as HotelProfile | undefined;
    const tz = ((await db.meta.get("hotel"))?.value as Snapshot["hotel"] | undefined)?.timeZone ?? "Asia/Kolkata";
    const user = (await db.meta.get("user"))?.value as Snapshot["user"] | undefined;

    const problem = clockProblem({
      now: now.getTime(),
      lastServerTime: (await db.meta.get("syncedAt"))?.value as string | undefined,
      lastIssuedAt: (await db.meta.get("lastBillAt"))?.value as string | undefined,
    });
    if (problem && !args.force) return { ok: false, reason: "clock", message: problem };

    const fy = financialYear(dayOf(now, tz));
    // The next serial is after both the counter kept on the device and any bill of this series the server told us about.
    const counters = ((await db.meta.get(counterKey))?.value ?? {}) as Counters;
    const known = (await db.bills.toArray()).filter((b) => (b as unknown as BillRecord).series === series && (b as unknown as BillRecord).fy === fy).map((b) => (b as unknown as BillRecord).seq ?? 0);
    const seq = Math.max(counters[`${series}:${fy}`] ?? 0, ...known) + 1;
    let number: string;
    try { number = formatBillNumber(series, fy, seq); } catch (error) { return { ok: false, reason: "exhausted", message: (error as Error).message }; }

    const issuedAt = now.toISOString();
    const snapshot = buildBillSnapshot({
      number, issuedAt,
      hotel: { name: profile?.name ?? "", address: profile?.address, state: profile?.state, gstin: profile?.gstin, gstRegistered: profile?.gstRegistered ?? false, timeZone: tz },
      booking: args.booking, bill: current, roomNumber: (id) => args.rooms.find((r) => r.id === id)?.number ?? "?",
    });
    const issue = { number, series, fy, seq, issuedAt, snapshot: snapshot as unknown as Record<string, unknown> };
    await db.meta.bulkPut([
      { key: counterKey, value: { ...counters, [`${series}:${fy}`]: seq } },
      { key: "lastBillAt", value: issuedAt },
    ]);
    const bill = (await store.save("bills", {
      ...current, status: "issued", number, series, fy, seq, issuedAt, issuedByName: user?.name ?? "", snapshot, issue,
    } as never)) as unknown as BillRecord;
    return { ok: true, number, bill };
  });
}
