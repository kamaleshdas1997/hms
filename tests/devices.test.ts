import { randomUUID } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";
import { DeviceError, checkDevice, listDevices, registerDevice, removeDevice } from "@/server/devices";
import { listHeld, reviewHeld } from "@/server/review";
import { applyChanges, holdAll, registerSyncTable } from "@/server/sync";
import { setManagerPermissions } from "@/server/manager-permissions";
import { removeManager } from "@/server/staff";
import { suspendHotel, reactivateHotel } from "@/server/hotels";
import type { SyncBatch } from "@/shared/sync";
import { admin, createHotel, createSuperUser, newDevice, type TestHotel, inHotel } from "./helpers";
import type { Actor } from "@/server/auth";

const applied: string[] = [];
registerSyncTable("device_notes", {
  permission: "booking.edit",
  async apply(_db, actor, change) {
    applied.push(`${change.id}:${actor.name}`);
  },
});

let superUser: Actor;
beforeAll(async () => {
  superUser = await createSuperUser();
});

const batch = (hotel: TestHotel, device: { deviceId: string; deviceSecret: string }, n = 1): SyncBatch => ({
  ...device, hotelId: hotel.id, sentAt: new Date().toISOString(),
  changes: Array.from({ length: n }, () => ({
    id: randomUUID(), table: "device_notes", recordId: randomUUID(), op: "put" as const, record: { text: "x" },
    deviceTime: new Date().toISOString(),
  })),
});

describe("registering devices", () => {
  it("registers once, at the first online login, and lists the hotel's devices for the owner", async () => {
    const hotel = await createHotel(superUser, "Devices");
    const [owner, manager] = [await hotel.owner(), await hotel.manager()];
    const a = await newDevice(owner);
    const b = await newDevice(manager);
    const again = await registerDevice(owner, { deviceId: a.deviceId, name: "Renamed", secret: "another-secret-value-1" });
    expect(again.registered).toBe(false);

    const all = await listDevices(owner);
    expect(all.map((d) => d.id).sort()).toEqual([a.deviceId, b.deviceId].sort());
    expect(all.find((d) => d.id === b.deviceId)).toMatchObject({ userName: "Manager", mine: false, removedAt: null });
    expect((await listDevices(manager)).map((d) => d.id)).toEqual([b.deviceId]); // a manager sees only their own

    const { rows } = await admin.query("select secret_hash from devices where id = $1", [a.deviceId]);
    expect(rows[0].secret_hash).not.toContain(a.deviceSecret); // only a hash is kept
    expect((await admin.query("select 1 from audit_log where action = 'device.registered' and entity_id = $1", [a.deviceId])).rowCount).toBe(1);
  });

  it("will not register another person's device id, or a short secret, or work for an unregistered device", async () => {
    const hotel = await createHotel(superUser, "Devices 2");
    const [owner, manager] = [await hotel.owner(), await hotel.manager()];
    const a = await newDevice(owner);
    await expect(registerDevice(manager, { deviceId: a.deviceId, name: "x", secret: "long-enough-secret-1" })).rejects.toThrow("permission");
    await expect(registerDevice(owner, { deviceId: randomUUID(), name: "x", secret: "short" })).rejects.toThrow("too short");
    await expect(checkDevice(owner, randomUUID())).rejects.toMatchObject({ code: "device_unknown" });
    await expect(applyChanges(manager, batch(hotel, a))).rejects.toMatchObject({ code: "device_unknown" }); // not theirs
  });
});

describe("removing a device", () => {
  it("is for the owner only, blocks its sync and its downloads, and is logged", async () => {
    const hotel = await createHotel(superUser, "Devices 3");
    const [owner, manager] = [await hotel.owner(), await hotel.manager()];
    const phone = await newDevice(manager);
    expect((await applyChanges(manager, batch(hotel, phone))).results[0]!.status).toBe("applied");

    await expect(removeDevice(manager, phone.deviceId)).rejects.toThrow("permission");
    await removeDevice(owner, phone.deviceId);
    await removeDevice(owner, phone.deviceId); // twice is fine

    await expect(applyChanges(manager, batch(hotel, phone))).rejects.toMatchObject({ code: "device_removed" });
    await expect(checkDevice(manager, phone.deviceId)).rejects.toBeInstanceOf(DeviceError);
    await expect(registerDevice(manager, { deviceId: phone.deviceId, name: "x", secret: "long-enough-secret-1" })).rejects.toMatchObject({ code: "device_removed" });
    // It cannot even hand over work without a login.
    await expect(holdAll(batch(hotel, phone), "x", false)).rejects.toThrow("permission");
    expect((await listDevices(owner)).find((d) => d.id === phone.deviceId)?.removedAt).toBeInstanceOf(Date);
    const audit = await admin.query("select actor_user_id from audit_log where action = 'device.removed' and entity_id = $1", [phone.deviceId]);
    expect(audit.rows).toEqual([{ actor_user_id: owner.userId }]);
  });
});

describe("access that ends while a device is offline", () => {
  it("holds changes for the owner when a permission was taken away, and the owner approves or discards", async () => {
    const hotel = await createHotel(superUser, "Held Permission");
    const [owner, manager] = [await hotel.owner(), await hotel.manager()];
    const phone = await newDevice(manager);
    await setManagerPermissions(owner, ["room.status"]); // booking.edit taken away
    const manager2 = await hotel.manager();
    const sent = batch(hotel, phone, 2);
    applied.length = 0;
    const reply = await applyChanges(manager2, sent);
    expect(reply.results.map((r) => r.status)).toEqual(["held", "held"]);
    expect(applied).toEqual([]); // nothing was applied

    const held = await listHeld(owner);
    expect(held).toHaveLength(2);
    expect(held[0]).toMatchObject({ userName: "Manager", table: "device_notes", review: null });
    await expect(listHeld(manager2)).rejects.toThrow("permission");
    await expect(reviewHeld(manager2, held[0]!.id, "approved")).rejects.toThrow("permission");

    await reviewHeld(owner, held[0]!.id, "approved");
    expect(applied).toEqual([`${held[0]!.id}:Owner`]); // applied as the owner, once
    await reviewHeld(owner, held[1]!.id, "discarded");
    await expect(reviewHeld(owner, held[0]!.id, "discarded")).rejects.toThrow("already approved");
    expect(applied).toHaveLength(1);
    const audit = await admin.query("select action, after from audit_log where action in ('sync.approved','sync.discarded','sync.held') and hotel_id = $1 order by created_at", [hotel.id]);
    expect(audit.rows.map((r) => r.action).sort()).toEqual(["sync.approved", "sync.discarded", "sync.held", "sync.held"]);
    expect(audit.rows.find((r) => r.action === "sync.approved")!.after.madeBy).toBe(manager.userId);
  });

  it("holds changes of a suspended hotel, and applies nothing", async () => {
    const hotel = await createHotel(superUser, "Held Suspended");
    const [owner, manager] = [await hotel.owner(), await hotel.manager()];
    const phone = await newDevice(manager);
    await suspendHotel(superUser, hotel.id, "Unpaid invoice");
    applied.length = 0;
    const reply = await applyChanges(await hotel.manager(), batch(hotel, phone));
    expect(reply).toMatchObject({ accessEnded: true });
    expect(reply.results[0]).toMatchObject({ status: "held", reason: expect.stringContaining("suspended") });
    expect(applied).toEqual([]);
    await reactivateHotel(superUser, hotel.id, "Paid");
    expect(await listHeld(await hotel.owner())).toHaveLength(1);
    expect(owner.userId).toBeTruthy();
  });

  it("holds work from a removed manager who can no longer log in, but only with the device's secret", async () => {
    const hotel = await createHotel(superUser, "Held Removed");
    const [owner, manager] = [await hotel.owner(), await hotel.manager()];
    const phone = await newDevice(manager);
    const sent = batch(hotel, phone);
    // Still a member who merely logged out: nothing is held, they log in again.
    await expect(holdAll(sent, "x", true)).rejects.toThrow("permission");

    await removeManager(owner, hotel.managerId);
    await expect(holdAll({ ...sent, deviceSecret: "not-the-right-secret-1" }, "x", true)).rejects.toThrow("permission");
    const results = await holdAll(sent, "The person lost access.", true);
    expect(results).toEqual([{ id: sent.changes[0]!.id, status: "held", reason: "The person lost access." }]);
    expect(await holdAll(sent, "again", true)).toHaveLength(1); // a repeat keeps one
    const held = await listHeld(owner);
    expect(held).toHaveLength(1);
    expect(held[0]!.userName).toBe("Manager");
    await reviewHeld(owner, held[0]!.id, "discarded");
    expect((await inHotel(hotel).query("select count(*)::int as n from sync_changes where id = $1", [sent.changes[0]!.id])).rows[0].n).toBe(1);
  });
});
