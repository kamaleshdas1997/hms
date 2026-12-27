import { beforeEach, describe, expect, it } from "vitest";
import { LocalDb } from "@/local/db";
import { Store } from "@/local/store";
import { deviceId, syncNow } from "@/local/sync";
import type { Snapshot } from "@/shared/offline";
import type { SyncBatch, SyncReply } from "@/shared/sync";

let n = 0;
let db: LocalDb;
let store: Store;
let clock = new Date("2027-03-10T06:00:00Z");

const snapshot = (): Snapshot => ({
  takenAt: clock.toISOString(), hotel: { id: "h1", name: "T", timeZone: "Asia/Kolkata" },
  user: { id: "u", name: "A", role: "owner" }, permissions: [], roomTypes: [], rooms: [], bookings: [], guests: [], payments: [], roomStatus: [], bills: [], creditNotes: [], prices: [], gstBrackets: [], settings: [],
});

/** A stand-in for the server: it keeps the ids it has seen, as the real one does. */
class FakeServer {
  seen = new Map<string, "applied" | "rejected">();
  applyCount = 0;
  order: string[] = [];
  mode: "ok" | "lose-reply" | "down" | "login" | "error" | "limited" = "ok";
  refuse: (change: SyncBatch["changes"][number]) => string | null = () => null;
  skew = 0;

  fetch = async (_url: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    if (this.mode === "down") throw new TypeError("Failed to fetch");
    if (this.mode === "login") return Response.json({ error: "Log in again to sync." }, { status: 401 });
    if (this.mode === "limited") return Response.json({ error: "Too many requests.", code: "rate_limited" }, { status: 429, headers: { "Retry-After": "42" } });
    if (this.mode === "error") return Response.json({ error: "Try later." }, { status: 500 });
    const batch = JSON.parse(String(init?.body)) as SyncBatch;
    const results = batch.changes.map((c) => {
      const known = this.seen.get(c.id);
      if (known) return { id: c.id, status: known };
      const reason = this.refuse(c);
      if (reason) { this.seen.set(c.id, "rejected"); return { id: c.id, status: "rejected" as const, reason }; }
      this.seen.set(c.id, "applied");
      this.applyCount++;
      this.order.push(c.recordId);
      return { id: c.id, status: "applied" as const };
    });
    if (this.mode === "lose-reply") throw new TypeError("connection lost halfway");
    const reply: SyncReply = { results, serverTime: clock.toISOString(), clockSkewSeconds: this.skew };
    return Response.json(reply);
  };
}
let server: FakeServer;
const run = () => syncNow({ db, fetch: server.fetch as typeof fetch, now: () => clock });

beforeEach(async () => {
  db = new LocalDb(`sync-${++n}`);
  store = new Store(db, () => clock);
  server = new FakeServer();
  await store.applySnapshot(snapshot());
});

describe("sending waiting changes", () => {
  it("sends in the order made and empties the queue", async () => {
    for (const number of ["1", "2", "3"]) await store.save("rooms", { number });
    expect(await store.pendingCount()).toBe(3);
    const rooms = (await db.outbox.orderBy("seq").toArray()).map((e) => e.recordId);
    expect(await run()).toEqual({ kind: "done", sent: 3 });
    expect(server.order).toEqual(rooms);
    expect(await store.pendingCount()).toBe(0);
    expect(await store.meta("lastSyncAt")).toBe(clock.toISOString());
  });

  it("waits as long as the server asks when it is sending too often, and loses nothing", async () => {
    await store.save("rooms", { number: "1" });
    server.mode = "limited";
    expect(await run()).toEqual({ kind: "limited", waitMs: 42_000 });
    expect(await store.pendingCount()).toBe(1);
    expect(await store.meta("syncError")).toBeUndefined(); // asked to wait is not a problem to show
    server.mode = "ok";
    expect(await run()).toEqual({ kind: "done", sent: 1 });
  });

  it("sends more than one batch", async () => {
    for (let i = 0; i < 120; i++) await store.save("rooms", { number: String(i) });
    expect(await run()).toEqual({ kind: "done", sent: 120 });
    expect(server.applyCount).toBe(120);
  });

  it("keeps everything when the internet is down, and sends it when it returns", async () => {
    await store.save("rooms", { number: "1" });
    server.mode = "down";
    expect(await run()).toEqual({ kind: "offline" });
    expect(await store.pendingCount()).toBe(1);
    server.mode = "ok";
    expect(await run()).toEqual({ kind: "done", sent: 1 });
    expect(await store.pendingCount()).toBe(0);
  });

  it("survives a connection lost halfway: the server got it, the device did not hear, the repeat does nothing", async () => {
    await store.save("rooms", { number: "1" });
    server.mode = "lose-reply";
    expect(await run()).toEqual({ kind: "offline" });
    expect(server.applyCount).toBe(1);
    expect(await store.pendingCount()).toBe(1); // still queued: the device cannot know
    server.mode = "ok";
    expect(await run()).toEqual({ kind: "done", sent: 1 });
    expect(server.applyCount).toBe(1); // not applied twice
    expect(await store.pendingCount()).toBe(0);
  });

  it("survives a closed app: a new session finds the queue and sends it", async () => {
    await store.save("rooms", { number: "1" });
    await store.save("rooms", { number: "2" });
    db.close();
    db = new LocalDb(db.name); // the app is opened again
    expect(await run()).toEqual({ kind: "done", sent: 2 });
    expect(server.applyCount).toBe(2);
  });

  it("keeps the queue when the server asks for a login or has a problem", async () => {
    await store.save("rooms", { number: "1" });
    server.mode = "login";
    expect(await run()).toEqual({ kind: "login" });
    server.mode = "error";
    expect(await run()).toEqual({ kind: "failed", message: "Try later." });
    expect(await store.meta("syncError")).toBe("Try later.");
    expect(await store.pendingCount()).toBe(1);
    server.mode = "ok";
    await run();
    expect(await store.meta("syncError")).toBeNull();
  });

  it("shows a refused change to the person instead of dropping it", async () => {
    const bad = await store.save("rooms", { number: "bad" });
    await store.save("rooms", { number: "fine" });
    server.refuse = (c) => ((c.record as { number?: string } | undefined)?.number === "bad" ? "Room 1 is already booked." : null);
    expect(await run()).toEqual({ kind: "done", sent: 2 });
    expect(await store.pendingCount()).toBe(0);
    expect(await db.refused.toArray()).toMatchObject([{ recordId: bad.id, reason: "Room 1 is already booked.", op: "put" }]);
    expect((await db.refused.toArray())[0]!.record).toMatchObject({ number: "bad" });
  });

  it("sends the device's own time as it was, and tells the person when the clock is wrong", async () => {
    clock = new Date("2020-01-01T00:00:00Z"); // a wrong date on the device
    const saved = await store.save("rooms", { number: "1" });
    server.skew = 220_000_000;
    await run();
    expect(saved.updatedAt).toBe("2020-01-01T00:00:00.000Z");
    expect(await store.meta("clockSkewSeconds")).toBe(220_000_000);
    clock = new Date("2027-03-10T06:00:00Z");
  });

  it("does nothing on a device with no hotel, and keeps one device id", async () => {
    const empty = new LocalDb(`sync-empty-${++n}`);
    expect(await syncNow({ db: empty, fetch: server.fetch as typeof fetch })).toEqual({ kind: "nothing" });
    expect(await deviceId(db)).toBe(await deviceId(db));
  });
});

describe("when the server turns the device away", () => {
  const runWith = (status: number, body: unknown) =>
    syncNow({ db, fetch: (async () => Response.json(body, { status })) as typeof fetch, now: () => clock });

  it("sends the device's id and secret, and keeps the queue while it is refused", async () => {
    await store.save("rooms", { number: "1" });
    let seen: SyncBatch | undefined;
    const spy = (async (_u: unknown, init?: RequestInit) => {
      seen = JSON.parse(String(init?.body));
      return Response.json({}, { status: 403 });
    }) as typeof fetch;
    await syncNow({ db, device: { id: "11111111-1111-4111-8111-111111111111", secret: "a-long-enough-secret" }, fetch: spy });
    expect(seen).toMatchObject({ deviceId: "11111111-1111-4111-8111-111111111111", deviceSecret: "a-long-enough-secret" });
    expect(await store.pendingCount()).toBe(1);
  });

  it("reports a removed device, and an unknown one", async () => {
    await store.save("rooms", { number: "1" });
    expect(await runWith(403, { error: "Removed.", code: "device_removed" })).toEqual({ kind: "removed" });
    expect(await runWith(403, { error: "Unknown.", code: "device_unknown" })).toEqual({ kind: "unregistered" });
    expect(await store.pendingCount()).toBe(1); // the caller decides what to clear
  });

  it("moves changes the server held for the owner out of the queue and shows them to the person", async () => {
    await store.save("rooms", { number: "1" });
    const held = (async (_u: unknown, init?: RequestInit) => {
      const batch = JSON.parse(String(init?.body)) as SyncBatch;
      const results = batch.changes.map((c) => ({ id: c.id, status: "held", reason: "You no longer have permission for this." }));
      return Response.json({ results, serverTime: clock.toISOString(), clockSkewSeconds: 0 });
    }) as typeof fetch;
    const outcome = await syncNow({ db, fetch: held, now: () => clock });
    expect(outcome).toEqual({ kind: "done", sent: 1 });
    expect(await store.pendingCount()).toBe(0);
    expect(await db.refused.toArray()).toMatchObject([{ kind: "held", reason: "You no longer have permission for this." }]);
  });
});
