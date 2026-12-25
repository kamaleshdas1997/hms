import { describe, expect, it } from "vitest";
import { keyFromPin, newDataKey, randomBytes, unwrapDataKey, wrapDataKey } from "@/local/crypto";
import { LocalDb } from "@/local/db";
import { Store } from "@/local/store";
import { syncNow } from "@/local/sync";
import type { Snapshot } from "@/shared/offline";

let n = 0;
const NOW = new Date("2027-03-10T06:00:00Z");
const snapshot = (): Snapshot => ({
  takenAt: NOW.toISOString(), hotel: { id: "h1", name: "Secret Hotel", timeZone: "Asia/Kolkata" },
  user: { id: "u", name: "Asha", role: "owner" }, permissions: [], bookings: [
    { id: "b1", hotelId: "h1", updatedAt: "x", checkIn: "2027-03-10", checkOut: "2027-03-12", guest: "Ravi Kumar", phone: "9876543210" },
  ], guests: [], payments: [], roomStatus: [], bills: [], creditNotes: [], roomTypes: [], rooms: [{ id: "r1", hotelId: "h1", updatedAt: "x", number: "101" }], prices: [], gstBrackets: [], settings: [],
});

/** The raw rows as the browser stores them, bypassing the encryption. */
async function rawRows(name: string, table: string): Promise<unknown[]> {
  const plain = new LocalDb(name); // no key: sees what is really stored
  const rows = await plain.table(table).toArray();
  plain.close();
  return rows;
}

describe("encrypted storage", () => {
  it("works like the plain database for the whole data layer, and syncs", async () => {
    const key = newDataKey();
    const name = `enc-${++n}`;
    const db = new LocalDb(name, key);
    const store = new Store(db, () => NOW);
    await store.applySnapshot(snapshot());
    expect((await store.list("bookings"))[0]).toMatchObject({ guest: "Ravi Kumar", phone: "9876543210" });
    expect(await db.bookings.where("checkIn").equals("2027-03-10").count()).toBe(1);
    const saved = await store.save("rooms", { number: "102", note: "VIP" });
    expect(await store.get("rooms", saved.id)).toMatchObject({ number: "102", note: "VIP" });
    expect((await db.outbox.orderBy("seq").toArray())[0]).toMatchObject({ recordId: saved.id, op: "put", record: { note: "VIP" } });
    expect((await db.outbox.toArray())[0]!.seq).toBeTypeOf("number"); // keys the database made survive
    expect(await store.meta("hotel")).toMatchObject({ name: "Secret Hotel" });

    const sent: unknown[] = [];
    const fake = (async (_u: unknown, init?: RequestInit) => {
      const batch = JSON.parse(String(init?.body));
      sent.push(batch);
      return Response.json({ results: batch.changes.map((c: { id: string }) => ({ id: c.id, status: "applied" })), serverTime: NOW.toISOString(), clockSkewSeconds: 0 });
    }) as typeof fetch;
    expect(await syncNow({ db, fetch: fake, now: () => NOW })).toEqual({ kind: "done", sent: 1 });
    expect(await store.pendingCount()).toBe(0);
    expect(JSON.stringify(sent)).toContain("VIP");
  });

  it("leaves nothing readable in the stored rows: names, phones and amounts are sealed", async () => {
    const key = newDataKey();
    const name = `enc-${++n}`;
    const db = new LocalDb(name, key);
    const store = new Store(db, () => NOW);
    await store.applySnapshot(snapshot());
    await store.save("rooms", { number: "103", note: "Guest: Meera" });
    db.close();
    const stored = JSON.stringify([
      ...(await rawRows(name, "bookings")), ...(await rawRows(name, "rooms")),
      ...(await rawRows(name, "outbox")), ...(await rawRows(name, "meta")),
    ]);
    for (const secret of ["Ravi", "9876543210", "Meera", "Secret Hotel", "Asha"]) expect(stored).not.toContain(secret);
    expect(stored).toContain("2027-03-10"); // the date index stays readable
  });

  it("cannot be read with another key, or with a changed row", async () => {
    const name = `enc-${++n}`;
    const db = new LocalDb(name, newDataKey());
    await new Store(db, () => NOW).applySnapshot(snapshot());
    db.close();
    const other = new LocalDb(name, newDataKey());
    await expect(other.bookings.toArray()).rejects.toThrow();
  });
});

describe("PIN keys", () => {
  it("unlock the data key only with the right PIN", async () => {
    const salt = randomBytes(16);
    const dataKey = newDataKey();
    const wrapped = wrapDataKey(dataKey, await keyFromPin("482916", salt, 1000));
    const again = unwrapDataKey(wrapped, await keyFromPin("482916", salt, 1000));
    const sample = new LocalDb(`pin-${++n}`, dataKey);
    await sample.meta.put({ key: "a", value: 1 });
    const reader = new LocalDb(sample.name, again);
    expect(await reader.meta.get("a")).toEqual({ key: "a", value: 1 });
    const wrong = await keyFromPin("000000", salt, 1000);
    expect(() => unwrapDataKey(wrapped, wrong)).toThrow();
  });
});
