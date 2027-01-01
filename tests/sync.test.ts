import { randomUUID } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";
import { AppError } from "@/server/errors";
import { applyChanges, registerSyncTable } from "@/server/sync";
import type { SyncBatch } from "@/shared/sync";
import { admin, createHotel, createSuperUser, newDevice, type TestHotel, inHotel } from "./helpers";

const applied: string[] = [];
registerSyncTable("test_notes", {
  permission: "booking.edit",
  async apply(_db, _actor, change) {
    if (change.record?.bad) throw new AppError("That note breaks a rule.");
    applied.push(change.id);
  },
});
registerSyncTable("test_admin", { permission: "hotel.edit", apply: async () => {} });

let hotel: TestHotel;
let device = "";
let deviceSecret = "";
let managerDevice = { deviceId: "", deviceSecret: "" };
beforeAll(async () => {
  hotel = await createHotel(await createSuperUser(), "Sync Hotel");
  ({ deviceId: device, deviceSecret } = await newDevice(await hotel.owner()));
  managerDevice = await newDevice(await hotel.manager());
});
const change = (over: Record<string, unknown> = {}) => ({
  id: randomUUID(), table: "test_notes", recordId: randomUUID(), op: "put" as const,
  record: { text: "hi" }, deviceTime: "2027-03-10T06:00:00.000Z", ...over,
});
const batch = (changes: ReturnType<typeof change>[], over: Partial<SyncBatch> = {}): SyncBatch => ({
  deviceId: device, deviceSecret, hotelId: hotel.id, sentAt: "2027-03-10T06:00:05.000Z", changes, ...over,
});
const NOW = new Date("2027-03-10T06:00:06.000Z");

describe("taking in synced changes", () => {
  it("applies changes in the order sent, and records when each was made and received", async () => {
    const owner = await hotel.owner();
    const [a, b] = [change({ record: { n: 1 } }), change({ record: { n: 2 } })];
    applied.length = 0;
    const reply = await applyChanges(owner, batch([a, b]), NOW);
    expect(reply.results).toEqual([{ id: a.id, status: "applied" }, { id: b.id, status: "applied" }].map((r) => ({ ...r, reason: undefined })));
    expect(applied).toEqual([a.id, b.id]);
    expect(reply.clockSkewSeconds).toBe(1);

    const { rows } = await inHotel(hotel).query(
      "select status, device_time, received_at, sent_at, device_id from sync_changes where id = $1", [a.id]);
    expect(rows[0]).toMatchObject({ status: "applied", device_id: device });
    expect(rows[0].device_time.toISOString()).toBe("2027-03-10T06:00:00.000Z");
    expect(rows[0].received_at.toISOString()).toBe(NOW.toISOString());
    const audit = await admin.query("select after, actor_user_id from audit_log where action = 'sync.applied' and entity_id = $1", [a.recordId]);
    expect(audit.rows[0].actor_user_id).toBe(owner.userId);
    expect(audit.rows[0].after).toMatchObject({
      changeId: a.id, deviceTime: "2027-03-10T06:00:00.000Z", receivedAt: NOW.toISOString(), clockWrong: false,
    });
  });

  it("does nothing the second time a change is sent, also when sent together", async () => {
    const owner = await hotel.owner();
    const c = change();
    applied.length = 0;
    const [first, second] = await Promise.all([applyChanges(owner, batch([c]), NOW), applyChanges(owner, batch([c]), NOW)]);
    expect(first.results[0]!.status).toBe("applied");
    expect(second.results[0]!.status).toBe("applied");
    expect(applied).toEqual([c.id]);
    const { rows } = await inHotel(hotel).query("select count(*)::int as n from sync_changes where id = $1", [c.id]);
    expect(rows[0].n).toBe(1);
    const audit = await admin.query("select count(*)::int as n from audit_log where action = 'sync.applied' and entity_id = $1", [c.recordId]);
    expect(audit.rows[0].n).toBe(1);
  });

  it("refuses what breaks a rule, says why, and still takes the changes after it", async () => {
    const owner = await hotel.owner();
    const [bad, good] = [change({ record: { bad: true } }), change()];
    applied.length = 0;
    const reply = await applyChanges(owner, batch([bad, good]), NOW);
    expect(reply.results[0]).toMatchObject({ id: bad.id, status: "rejected", reason: "That note breaks a rule." });
    expect(reply.results[1]).toMatchObject({ id: good.id, status: "applied" });
    expect(applied).toEqual([good.id]);
    // Sent again, it is refused the same way, once.
    const again = await applyChanges(owner, batch([bad]), NOW);
    expect(again.results[0]).toMatchObject({ status: "rejected", reason: "That note breaks a rule." });
    const audit = await admin.query("select after from audit_log where action = 'sync.rejected' and entity_id = $1", [bad.recordId]);
    expect(audit.rows).toHaveLength(1);
    expect(audit.rows[0].after.reason).toBe("That note breaks a rule.");
  });

  it("checks permission again for each change", async () => {
    const manager = await hotel.manager(); // has booking.edit, not hotel.edit
    const reply = await applyChanges(manager, batch([change(), change({ table: "test_admin" })], managerDevice), NOW);
    expect(reply.results[0]!.status).toBe("applied");
    // Not refused outright: kept for the owner, who decides.
    expect(reply.results[1]).toMatchObject({ status: "held", reason: expect.stringContaining("permission") });
  });

  it("refuses tables it does not know, and a batch for another hotel", async () => {
    const owner = await hotel.owner();
    const reply = await applyChanges(owner, batch([change({ table: "nope" })]), NOW);
    expect(reply.results[0]).toMatchObject({ status: "rejected", reason: expect.stringContaining("cannot sync") });
    await expect(applyChanges(owner, batch([change()], { hotelId: randomUUID() }), NOW)).rejects.toThrow("another hotel");
  });

  it("keeps one hotel's change ids apart from another's: the same id is a separate change in each", async () => {
    const other = await createHotel(await createSuperUser(), "Other Hotel");
    const otherDevice = await newDevice(await other.owner());
    const c = change();
    await applyChanges(await hotel.owner(), batch([c]), NOW);
    // Each hotel keeps its changes in its own schema, so the other hotel's owner sending the same id is a new change there: it is applied for
    // them, and it neither reads nor replaces the first hotel's.
    const reply = await applyChanges(await other.owner(), { ...batch([c], otherDevice), hotelId: other.id }, NOW);
    expect(reply.results[0]).toMatchObject({ id: c.id, status: "applied" });
    expect((await inHotel(hotel).query("select hotel_id from sync_changes where id = $1", [c.id])).rows).toEqual([{ hotel_id: hotel.id }]);
    expect((await inHotel(other).query("select hotel_id from sync_changes where id = $1", [c.id])).rows).toEqual([{ hotel_id: other.id }]);
  });

  it("keeps the device's time but marks a wrong clock", async () => {
    const owner = await hotel.owner();
    const c = change({ deviceTime: "2020-01-01T00:00:00.000Z" });
    const reply = await applyChanges(owner, batch([c], { sentAt: "2020-01-01T00:00:01.000Z" }), NOW);
    expect(reply.clockSkewSeconds).toBeGreaterThan(300);
    expect(reply.results[0]!.status).toBe("applied");
    const audit = await admin.query("select after from audit_log where action = 'sync.applied' and entity_id = $1", [c.recordId]);
    expect(audit.rows[0].after).toMatchObject({ clockWrong: true, deviceTime: "2020-01-01T00:00:00.000Z", receivedAt: NOW.toISOString() });
  });
});
