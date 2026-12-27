import Dexie from "dexie";
import { beforeEach, describe, expect, it } from "vitest";
import { newDataKey } from "@/local/crypto";
import { LocalDb } from "@/local/db";
import { encryption } from "@/local/encrypt";
import { newId } from "@/local/ids";
import { Store } from "@/local/store";
import { checkStorage, storageMessage, LOW_BYTES } from "@/local/storage";
import { dayOf, inWindow, keepWindow, type Snapshot } from "@/shared/offline";

const NOW = new Date("2027-03-10T06:00:00Z");
let n = 0;
let db: LocalDb;
let store: Store;

function snapshot(over: Partial<Snapshot> = {}, hotelId = "h1"): Snapshot {
  return {
    takenAt: NOW.toISOString(),
    hotel: { id: hotelId, name: "Test", timeZone: "Asia/Kolkata" },
    user: { id: "u1", name: "Asha", role: "owner" },
    permissions: ["booking.edit"],
    roomTypes: [], rooms: [], bookings: [], guests: [], payments: [], roomStatus: [], bills: [], creditNotes: [], prices: [], settings: [],
    ...over,
  };
}
const booking = (id: string, checkIn: string, checkOut: string) => ({ id, hotelId: "h1", updatedAt: "x", checkIn, checkOut });

beforeEach(() => {
  db = new LocalDb(`test-${++n}`);
  store = new Store(db, () => NOW);
});

describe("ids", () => {
  it("are unique, time ordered UUIDs", () => {
    const ids = Array.from({ length: 2000 }, (_, i) => newId(1_800_000_000_000 + i));
    expect(new Set(ids).size).toBe(2000);
    expect(ids[0]).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect([...ids].sort()).toEqual(ids);
  });
});

describe("keep window", () => {
  it("is 30 days back to 365 ahead in the hotel's own day", () => {
    expect(keepWindow(NOW, "Asia/Kolkata")).toEqual({ from: "2027-02-08", to: "2028-03-09" });
    expect(dayOf(new Date("2027-03-10T20:00:00Z"), "Asia/Kolkata")).toBe("2027-03-11"); // already tomorrow there
    const w = { from: "2027-02-08", to: "2028-03-09" };
    expect(inWindow({ checkIn: "2027-01-01", checkOut: "2027-02-08" }, w)).toBe(true); // still staying that day
    expect(inWindow({ checkIn: "2027-01-01", checkOut: "2027-02-07" }, w)).toBe(false);
    expect(inWindow({ checkIn: "2028-03-09", checkOut: "2028-03-12" }, w)).toBe(true);
    expect(inWindow({ checkIn: "2028-03-10", checkOut: "2028-03-12" }, w)).toBe(false);
  });
});

describe("the shared data layer", () => {
  it("needs one online load first, then reads and saves with no server", async () => {
    await expect(store.save("rooms", { number: "101" })).rejects.toThrow("Log in online once");
    await store.applySnapshot(snapshot({ rooms: [{ id: "r1", hotelId: "h1", updatedAt: "x", number: "101" }] }));
    expect((await store.list("rooms")).map((r) => r.number)).toEqual(["101"]);
    const saved = await store.save("rooms", { number: "102" });
    expect(saved).toMatchObject({ hotelId: "h1", number: "102", updatedAt: NOW.toISOString() });
    expect(await store.get("rooms", saved.id)).toEqual(saved);
    expect(await store.pendingCount()).toBe(1);
    await store.remove("rooms", "r1");
    expect(await store.list("rooms")).toHaveLength(1);
    expect(await db.outbox.toArray()).toMatchObject([
      { table: "rooms", recordId: saved.id, op: "put" },
      { table: "rooms", recordId: "r1", op: "delete" },
    ]);
  });

  it("survives a restart: a new connection sees the same data", async () => {
    await store.applySnapshot(snapshot());
    await store.save("rooms", { number: "7" });
    db.close();
    const again = new Store(new LocalDb(db.name), () => NOW);
    expect((await again.list("rooms")).map((r) => r.number)).toEqual(["7"]);
    expect(await again.pendingCount()).toBe(1);
  });

  it("saves a record and its queue line together or not at all", async () => {
    await store.applySnapshot(snapshot());
    await db.outbox.hook("creating", () => { throw new Error("disk full"); });
    await expect(store.save("rooms", { number: "9" })).rejects.toThrow();
    expect(await db.rooms.count()).toBe(0);
  });

  it("keeps bookings in the window only, and holds the hotel's settings", async () => {
    await store.applySnapshot(snapshot({
      bookings: [
        booking("old", "2026-01-01", "2026-01-05"),
        booking("recent", "2027-02-07", "2027-02-09"),
        booking("far", "2029-01-01", "2029-01-05"),
      ],
      prices: [{ id: "p", hotelId: "h1", updatedAt: "x" }],
      settings: [{ key: "timeZone", value: "Asia/Kolkata" }],
    }));
    expect((await store.list("bookings")).map((b) => b.id)).toEqual(["recent"]);
    expect(await db.prices.count()).toBe(1);
    expect(await store.meta("settings")).toEqual([{ key: "timeZone", value: "Asia/Kolkata" }]);
  });

  it("a refresh never drops or overwrites a change that is waiting", async () => {
    await store.applySnapshot(snapshot({ rooms: [{ id: "r1", hotelId: "h1", updatedAt: "x", number: "old" }] }));
    await store.save("rooms", { id: "r1", number: "mine" });
    const mine = await store.save("rooms", { number: "new" });
    await store.applySnapshot(snapshot({ rooms: [{ id: "r1", hotelId: "h1", updatedAt: "y", number: "server" }] }));
    expect((await store.get("rooms", "r1"))?.number).toBe("mine");
    expect(await store.get("rooms", mine.id)).toBeDefined();
    expect(await store.pendingCount()).toBe(2);
  });

  it("holds only one hotel, and will not drop another hotel's waiting changes", async () => {
    await store.applySnapshot(snapshot({ rooms: [{ id: "r1", hotelId: "h1", updatedAt: "x" }] }));
    await store.save("rooms", { number: "1" });
    await expect(store.applySnapshot(snapshot({}, "h2"))).rejects.toThrow("changes to send");
    await db.outbox.clear();
    await store.applySnapshot(snapshot({}, "h2"));
    expect(await db.rooms.count()).toBe(0);
    expect((await store.meta<{ id: string }>("hotel"))?.id).toBe("h2");
  });
});

describe("updating the local database", () => {
  it("keeps data and waiting changes through the upgrade to version 2, giving each an id", async () => {
    const name = `upgrade-${++n}`;
    // The database as the first release left it: version 1, with a change waiting.
    const v1 = new Dexie(name);
    v1.version(1).stores({
      rooms: "id", bookings: "id, checkIn, checkOut", prices: "id", gstBrackets: "id",
      outbox: "++seq, table, recordId", meta: "key",
    });
    await v1.table("rooms").put({ id: "r1", hotelId: "h1", updatedAt: "x", number: "5" });
    await v1.table("outbox").bulkAdd([
      { table: "rooms", recordId: "r1", op: "put", record: { id: "r1" }, createdAt: "a" },
      { table: "rooms", recordId: "r2", op: "delete", createdAt: "b" },
    ]);
    v1.close();

    const v2 = new LocalDb(name);
    const waiting = await v2.outbox.orderBy("seq").toArray();
    expect(waiting.map((w) => w.recordId)).toEqual(["r1", "r2"]); // order kept
    expect(new Set(waiting.map((w) => w.changeId)).size).toBe(2);
    expect(waiting.every((w) => /^[0-9a-f-]{36}$/.test(w.changeId))).toBe(true);
    expect(await v2.rooms.get("r1")).toMatchObject({ number: "5" });
    expect(await v2.refused.count()).toBe(0);
  });

  it("gives each room the rate its GST bracket had, in the upgrade to version 9, also when the rows are sealed", async () => {
    for (const key of [undefined, newDataKey()]) {
      const name = `upgrade-${++n}`;
      const v8 = new Dexie(name);
      if (key) v8.use(encryption(key));
      v8.version(8).stores({
        rooms: "id", roomTypes: "id", bookings: "id, checkIn, checkOut", prices: "id", gstBrackets: "id", guests: "id, name", payments: "id, bookingId",
        roomStatus: "id", bills: "id, bookingId", creditNotes: "id, billId", outbox: "++seq, &changeId, table, recordId", refused: "++id, &changeId", meta: "key",
      });
      const rates = [{ rateBp: 500, effectiveFrom: "2017-07-01" }, { rateBp: 1200, effectiveFrom: "2020-01-01" }, { rateBp: 4000, effectiveFrom: "2999-01-01" }];
      await v8.table("gstBrackets").put({ id: "g", hotelId: "h1", updatedAt: "x", name: "T", retired: false, rates });
      await v8.table("rooms").put({ id: "r1", hotelId: "h1", updatedAt: "x", number: "5", gstBracketId: "g" });
      await v8.table("outbox").add({ changeId: "c1", table: "bookings", recordId: "b1", op: "put", record: { id: "b1", note: "mine" }, createdAt: "a" });
      v8.close();
      const now = new LocalDb(name, key);
      expect(await now.rooms.get("r1")).toMatchObject({ number: "5", gstRateBp: 1200 });
      expect(await now.outbox.toArray()).toMatchObject([{ changeId: "c1", record: { note: "mine" } }]);
      expect(now.tables.map((t) => t.name)).not.toContain("gstBrackets");
      now.close();
    }
  });

  it("keeps waiting changes when a later version adds an index", async () => {
    const name = `upgrade-${++n}`;
    const first = new LocalDb(name);
    const old = new Store(first, () => NOW);
    await old.applySnapshot(snapshot());
    const saved = await old.save("rooms", { number: "5" });
    first.close();

    class Next extends LocalDb {
      constructor() {
        super(name);
        this.version(10).stores({ rooms: "id, number" }).upgrade((tx) => tx.table("rooms").toCollection().modify({ upgraded: true }));
      }
    }
    const next = new Next();
    expect(await next.outbox.toArray()).toMatchObject([{ recordId: saved.id, op: "put" }]);
    expect(await next.rooms.get(saved.id)).toMatchObject({ number: "5", upgraded: true });
    expect(await next.rooms.where("number").equals("5").count()).toBe(1);
  });
});

describe("storage", () => {
  const storage = (persisted: boolean, allow: boolean, usage: number, quota: number) => ({
    persisted: async () => persisted,
    persist: async () => allow,
    estimate: async () => ({ usage, quota }),
  });
  const GB = 1024 ** 3;

  it("asks the browser to keep the data, and says when it will not", async () => {
    expect((await checkStorage(storage(false, true, 1, 10 * GB))).kind).toBe("ok");
    const refused = await checkStorage(storage(false, false, 1, 10 * GB));
    expect(refused).toMatchObject({ kind: "warning", reason: "not-protected" });
    expect(storageMessage(refused)).toContain("not agreed");
  });

  it("warns when space is low", async () => {
    const low = await checkStorage(storage(true, true, 9.5 * GB, 10 * GB));
    expect(low).toMatchObject({ kind: "warning", reason: "low" });
    expect(await checkStorage(storage(true, true, 300, LOW_BYTES + 200))).toMatchObject({ reason: "low" });
    expect(storageMessage(await checkStorage(storage(true, true, 1, 10 * GB)))).toBeNull();
    expect((await checkStorage(undefined as never)).kind).toBe("unknown");
  });
});
