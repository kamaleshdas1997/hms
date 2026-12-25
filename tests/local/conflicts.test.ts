import { beforeEach, describe, expect, it } from "vitest";
import { LocalDb } from "@/local/db";
import { chooseOption, keepServerValue, sendMyValue } from "@/local/resolve";
import { Store } from "@/local/store";
import { syncNow } from "@/local/sync";
import type { Snapshot } from "@/shared/offline";
import type { SyncBatch, SyncResult } from "@/shared/sync";

let n = 0;
let db: LocalDb;
let store: Store;
const NOW = new Date("2027-03-10T06:00:00Z");
const room = { id: "r1", hotelId: "h1", updatedAt: "x", name: "Deluxe", price: 1000 };
const snapshot = (): Snapshot => ({
  takenAt: NOW.toISOString(), hotel: { id: "h1", name: "T", timeZone: "Asia/Kolkata" },
  user: { id: "u", name: "A", role: "owner" }, permissions: [], roomTypes: [], rooms: [room], bookings: [], guests: [], payments: [], roomStatus: [], bills: [], creditNotes: [], prices: [], gstBrackets: [], settings: [],
});
let sent: SyncBatch[] = [];
let answer: (b: SyncBatch) => SyncResult[] = () => [];
const fakeFetch = (async (_u: unknown, init?: RequestInit) => {
  const batch = JSON.parse(String(init?.body)) as SyncBatch;
  sent.push(batch);
  return Response.json({ results: answer(batch), serverTime: NOW.toISOString(), clockSkewSeconds: 0 });
}) as typeof fetch;
const run = () => syncNow({ db, fetch: fakeFetch, now: () => NOW });

beforeEach(async () => {
  db = new LocalDb(`conf-${++n}`);
  store = new Store(db, () => NOW);
  sent = [];
  await store.applySnapshot(snapshot());
});

describe("what a change carries for the server", () => {
  it("knows the record as it was before the first waiting change", async () => {
    await store.save("rooms", { id: "r1", name: "Deluxe", price: 1200 });
    await store.save("rooms", { id: "r1", name: "Sea View", price: 1200 });
    const [first, second] = await db.outbox.orderBy("seq").toArray();
    expect(first!.base).toMatchObject({ name: "Deluxe", price: 1000 });
    expect(second!.base).toMatchObject({ name: "Deluxe", price: 1000 }); // still the server's version
    const fresh = await store.save("rooms", { name: "New" });
    expect((await db.outbox.where("recordId").equals(fresh.id).first())!.base).toBeUndefined();
  });
});

describe("conflicts and refusals on the device", () => {
  it("keeps a conflict for the person, then 'Use mine' sends it again from the server's value", async () => {
    await store.save("rooms", { id: "r1", name: "Deluxe", price: 1500 });
    const conflicts = [{ field: "price", serverValue: 1200, yourValue: 1500 }];
    answer = (b) => b.changes.map((c) => ({ id: c.id, status: "applied" as const, conflicts }));
    await run();
    expect(await store.pendingCount()).toBe(0);
    const [item] = await db.refused.toArray();
    expect(item).toMatchObject({ kind: "conflict", recordId: "r1", conflicts });

    await sendMyValue(db, item!, "price", NOW);
    expect(await db.refused.count()).toBe(0);
    answer = (b) => b.changes.map((c) => ({ id: c.id, status: "applied" as const }));
    await run();
    const resend = sent.at(-1)!.changes[0]!;
    expect(resend).toMatchObject({ recordId: "r1", record: { id: "r1", price: 1500 }, base: { price: 1200 }, resolves: item!.changeId });
  });

  it("'Keep theirs' drops only that field's conflict", async () => {
    await db.refused.add({
      kind: "conflict", changeId: "c", table: "rooms", recordId: "r1", op: "put", reason: "x", madeAt: "a", refusedAt: "b",
      conflicts: [{ field: "price", serverValue: 1, yourValue: 2 }, { field: "name", serverValue: "a", yourValue: "b" }],
    });
    const [item] = await db.refused.toArray();
    await keepServerValue(db, item!, "price");
    expect((await db.refused.toArray())[0]!.conflicts).toEqual([{ field: "name", serverValue: "a", yourValue: "b" }]);
    await keepServerValue(db, (await db.refused.toArray())[0]!, "name");
    expect(await db.refused.count()).toBe(0);
    expect(await store.pendingCount()).toBe(0);
  });

  it("a refused change shows its choices, and picking one sends the change again with the fix", async () => {
    await store.save("rooms", { id: "b1", room: "101" });
    answer = (b) => b.changes.map((c) => ({
      id: c.id, status: "rejected" as const, reason: "Room 101 is already booked.",
      choices: [{ label: "Move to room 102", patch: { room: "102" } }, { label: "Dismiss" }],
    }));
    await run();
    const [item] = await db.refused.toArray();
    expect(item).toMatchObject({ kind: "refused", reason: "Room 101 is already booked." });
    expect(item!.choices).toHaveLength(2);
    await chooseOption(db, item!, item!.choices![0]!, NOW);
    expect(await db.refused.count()).toBe(0);
    answer = (b) => b.changes.map((c) => ({ id: c.id, status: "applied" as const }));
    await run();
    expect(sent.at(-1)!.changes[0]).toMatchObject({ recordId: "b1", record: { id: "b1", room: "102" }, resolves: item!.changeId });
    // Dismiss gives it up knowingly.
    await db.refused.add({ ...item!, id: undefined });
    const again = (await db.refused.toArray())[0]!;
    await chooseOption(db, again, again.choices![1]!, NOW);
    expect(await db.refused.count()).toBe(0);
  });
});
