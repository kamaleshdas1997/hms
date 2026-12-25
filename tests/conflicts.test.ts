import { randomUUID } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";
import { NeedsAttention, assertNewEntry, mergeFields } from "@/server/conflicts";
import { applyChanges, registerSyncTable } from "@/server/sync";
import type { SyncBatch } from "@/shared/sync";
import { admin, createHotel, createSuperUser, newDevice, type TestHotel } from "./helpers";

describe("merging by field", () => {
  const base = { name: "Deluxe", price: 1000, floor: 2 };
  it("combines changes to different fields", () => {
    const server = { ...base, price: 1200 }; // someone else changed the price
    const mine = { ...base, name: "Deluxe Sea View" };
    expect(mergeFields(base, server, mine)).toEqual({ apply: { name: "Deluxe Sea View" }, conflicts: [] });
  });
  it("keeps the server's value when both changed the same field, and reports both values", () => {
    const result = mergeFields(base, { ...base, price: 1200 }, { ...base, price: 1500 });
    expect(result.apply).toEqual({});
    expect(result.conflicts).toEqual([{ field: "price", serverValue: 1200, yourValue: 1500 }]);
  });
  it("has no conflict when both made the same change, or when nothing changed", () => {
    expect(mergeFields(base, { ...base, price: 1500 }, { ...base, price: 1500 })).toEqual({ apply: {}, conflicts: [] });
    expect(mergeFields(base, { ...base, price: 1200 }, base)).toEqual({ apply: {}, conflicts: [] });
  });
  it("applies a new record's fields, and never lets a device set system fields", () => {
    expect(mergeFields(undefined, {}, { id: "x", hotelId: "other", updatedAt: "1", name: "A" }).apply).toEqual({ name: "A" });
  });
  it("compares objects by value", () => {
    const b = { tags: ["a"] };
    expect(mergeFields(b, { tags: ["a"] }, { tags: ["a", "b"] }).apply).toEqual({ tags: ["a", "b"] });
  });
});

// A stand-in for a table, to show a handler using the rules end to end.
const rooms = new Map<string, Record<string, unknown>>();
const payments = new Map<string, Record<string, unknown>>();
registerSyncTable("conflict_rooms", {
  permission: "booking.edit",
  async apply(_db, _actor, change) {
    const mine = change.record ?? {};
    const server = rooms.get(change.recordId);
    if (!server) { rooms.set(change.recordId, { ...mine }); return; }
    const { apply, conflicts } = mergeFields(change.base, server, mine);
    rooms.set(change.recordId, { ...server, ...apply });
    return { conflicts };
  },
});
registerSyncTable("conflict_payments", {
  permission: "booking.edit",
  async apply(_db, _actor, change) {
    assertNewEntry(payments.get(change.recordId), "payment");
    payments.set(change.recordId, change.record ?? {});
  },
});
registerSyncTable("conflict_bookings", {
  permission: "booking.edit",
  async apply(_db, _actor, change) {
    if (change.record?.room === "101") {
      throw new NeedsAttention("Room 101 is already booked for those dates.", [
        { label: "Move to room 102", patch: { room: "102" } },
        { label: "Dismiss" },
      ]);
    }
  },
});

let hotel: TestHotel;
let device = "";
let deviceSecret = "";
beforeAll(async () => {
  hotel = await createHotel(await createSuperUser(), "Conflict Hotel");
  ({ deviceId: device, deviceSecret } = await newDevice(await hotel.owner()));
});
const send = async (table: string, recordId: string, record: Record<string, unknown>, base?: Record<string, unknown>, resolves?: string) => {
  const id = randomUUID();
  const batch: SyncBatch = {
    deviceId: device, deviceSecret, hotelId: hotel.id, sentAt: new Date().toISOString(),
    changes: [{ id, table, recordId, op: "put", record, ...(base ? { base } : {}), ...(resolves ? { resolves } : {}), deviceTime: new Date().toISOString() }],
  };
  return { id, result: (await applyChanges(await hotel.owner(), batch)).results[0]! };
};

describe("conflicts reaching the server", () => {
  it("combines two devices' changes to one record, and settles a clash by the person's pick", async () => {
    const recordId = randomUUID();
    const base = { name: "Deluxe", price: 1000 };
    await send("conflict_rooms", recordId, base);
    const first = await send("conflict_rooms", recordId, { ...base, price: 1200 }, base); // device A
    expect(first.result).toMatchObject({ status: "applied" });
    expect(first.result.conflicts).toBeUndefined();
    const second = await send("conflict_rooms", recordId, { name: "Sea View", price: 1500 }, base); // device B
    expect(second.result.status).toBe("applied");
    expect(second.result.conflicts).toEqual([{ field: "price", serverValue: 1200, yourValue: 1500 }]);
    expect(rooms.get(recordId)).toMatchObject({ name: "Sea View", price: 1200 }); // combined, server's price kept

    // Sent again, the same answer comes back and nothing changes.
    const repeat = await applyChanges(await hotel.owner(), {
      deviceId: device, deviceSecret, hotelId: hotel.id, sentAt: new Date().toISOString(),
      changes: [{ id: second.id, table: "conflict_rooms", recordId, op: "put", deviceTime: new Date().toISOString() }],
    });
    expect(repeat.results[0]!.conflicts).toEqual(second.result.conflicts);

    const audit = await admin.query("select after from audit_log where action = 'sync.conflict' and entity_id = $1", [recordId]);
    expect(audit.rows).toHaveLength(1);
    expect(audit.rows[0].after.conflicts).toEqual([{ field: "price", kept: 1200, notKept: 1500 }]);

    // The second person picks "Use mine": sent again starting from the server's value.
    const mine = await send("conflict_rooms", recordId, { price: 1500 }, { price: 1200 }, second.id);
    expect(mine.result.conflicts).toBeUndefined();
    expect(rooms.get(recordId)).toMatchObject({ price: 1500 });
    const resolved = await admin.query("select after from audit_log where action = 'sync.applied' and entity_id = $1 order by created_at desc limit 1", [recordId]);
    expect(resolved.rows[0].after.resolves).toBe(second.id);
  });

  it("keeps both entries of a record that only grows, and never overwrites one", async () => {
    const [a, b] = [randomUUID(), randomUUID()];
    expect((await send("conflict_payments", a, { amount: 500 })).result.status).toBe("applied");
    expect((await send("conflict_payments", b, { amount: 700 })).result.status).toBe("applied");
    expect(payments.get(a)).toEqual({ amount: 500 });
    expect(payments.get(b)).toEqual({ amount: 700 });
    const overwrite = await send("conflict_payments", a, { amount: 1 });
    expect(overwrite.result).toMatchObject({ status: "rejected", reason: expect.stringContaining("cannot be changed") });
    expect(payments.get(a)).toEqual({ amount: 500 });
  });

  it("sends a rule-breaking change to Needs attention with the reason and choices", async () => {
    const { result, id } = await send("conflict_bookings", randomUUID(), { room: "101" });
    expect(result).toMatchObject({ status: "rejected", reason: "Room 101 is already booked for those dates." });
    expect(result.choices).toEqual([{ label: "Move to room 102", patch: { room: "102" } }, { label: "Dismiss" }]);
    const audit = await admin.query("select after from audit_log where action = 'sync.rejected' and after->>'changeId' = $1", [id]);
    expect(audit.rows[0].after.reason).toContain("already booked");
    // The same change sent again gets the same choices.
    const again = (await applyChanges(await hotel.owner(), {
      deviceId: device, deviceSecret, hotelId: hotel.id, sentAt: new Date().toISOString(),
      changes: [{ id, table: "conflict_bookings", recordId: "x", op: "put", deviceTime: new Date().toISOString() }],
    })).results[0]!;
    expect(again.choices).toEqual(result.choices);
  });
});
