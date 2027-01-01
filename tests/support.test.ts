import { describe, expect, it } from "vitest";
import { findActor, logOut, SUSPENDED_MESSAGE } from "@/server/auth";
import { eq } from "drizzle-orm";
import { count } from "drizzle-orm";
import { withDb } from "@/server/db";
import { rolePermissions } from "@/server/schema";
import { endSupport, reactivateHotel, startSupport, suspendHotel } from "@/server/hotels";
import { getManagerPermissions, setManagerPermissions } from "@/server/manager-permissions";
import { addManager, listManagers } from "@/server/staff";
import { actorOf, admin, createHotel, createSuperUser, logInAs, newEmail, PASSWORD } from "./helpers";

const REASON = "The owner cannot add a manager";

async function setup() {
  const superUser = await createSuperUser();
  const hotel = await createHotel(superUser);
  const superBrowser = await logInAs(superUser.email, PASSWORD);
  return { superUser, hotel, superBrowser, superActor: () => actorOf(superBrowser) };
}

const entries = async (hotelId: string, actions: string[]) =>
  (
    await admin.query(
      `select action, actor_user_id, support, after from audit_log
       where hotel_id = $1 and action = any($2) order by created_at, id`,
      [hotelId, actions],
    )
  ).rows;

describe("suspending a hotel", () => {
  it("shows its owner and managers a message, and blocks what they do", async () => {
    const { hotel, superActor } = await setup();
    await suspendHotel(await superActor(), hotel.id, "Unpaid");
    for (const person of [await hotel.owner(), await hotel.manager()]) {
      expect(person.hotel).toMatchObject({ id: hotel.id, status: "suspended" });
      expect(person.permissions.size).toBe(0);
    }
    await expect(listManagers(await hotel.owner())).rejects.toThrow(SUSPENDED_MESSAGE);
    await expect(getManagerPermissions(await hotel.owner())).rejects.toThrow(SUSPENDED_MESSAGE);
    await expect(setManagerPermissions(await hotel.owner(), [])).rejects.toThrow(SUSPENDED_MESSAGE);
    await expect(
      addManager(await hotel.owner(), { name: "New", email: newEmail() }),
    ).rejects.toThrow(SUSPENDED_MESSAGE);
  });

  it("is enforced by the database even if the app forgets", async () => {
    const { hotel, superActor } = await setup();
    const owner = await hotel.owner();
    const read = () => withDb({ userId: owner.userId, hotelId: hotel.id }, (db) => db.select({ n: count() }).from(rolePermissions).then((r) => r[0]!.n));
    expect(await read()).toBeGreaterThan(0);
    await suspendHotel(await superActor(), hotel.id);
    expect(await read()).toBe(0);
    await reactivateHotel(await superActor(), hotel.id);
    expect(await read()).toBeGreaterThan(0);
  });

  it("is undone by reactivating, and both are in the audit log", async () => {
    const { hotel, superUser, superActor } = await setup();
    await suspendHotel(await superActor(), hotel.id, "Unpaid invoice");
    await reactivateHotel(await superActor(), hotel.id, "Paid");
    expect((await hotel.owner()).hotel?.status).toBe("active");
    await expect(listManagers(await hotel.owner())).resolves.toHaveLength(1);
    const log = await entries(hotel.id, ["hotel.suspended", "hotel.reactivated"]);
    expect(log.map((e) => e.action)).toEqual(["hotel.suspended", "hotel.reactivated"]);
    expect(log.every((e) => e.actor_user_id === superUser.userId && !e.support)).toBe(true);
    expect(log[0].after).toMatchObject({ status: "suspended", reason: "Unpaid invoice" });
  });

  it("refuses a hotel that is already in that state, and anyone but the super user", async () => {
    const { hotel, superActor } = await setup();
    await expect(reactivateHotel(await superActor(), hotel.id)).rejects.toThrow("not suspended");
    await suspendHotel(await superActor(), hotel.id);
    await expect(suspendHotel(await superActor(), hotel.id)).rejects.toThrow("already suspended");
    // They are held back by the suspension before the permission check even starts.
    await expect(reactivateHotel(await hotel.owner(), hotel.id)).rejects.toThrow(SUSPENDED_MESSAGE);
    await expect(suspendHotel(await hotel.manager(), hotel.id)).rejects.toThrow(SUSPENDED_MESSAGE);
    await reactivateHotel(await superActor(), hotel.id);
    await expect(suspendHotel(await hotel.owner(), hotel.id)).rejects.toThrow("permission");
    await expect(suspendHotel(await hotel.manager(), hotel.id)).rejects.toThrow("permission");
    await expect(suspendHotel(await superActor(), crypto.randomUUID())).rejects.toThrow("not found");
  });

  it("still lists a suspended hotel for its people, with its status", async () => {
    const { hotel, superActor } = await setup();
    await suspendHotel(await superActor(), hotel.id);
    const owner = await hotel.owner();
    expect(owner.hotels).toHaveLength(1);
    expect(owner.hotels[0]).toMatchObject({ status: "suspended" });
  });

  it("does not stop the super user from opening a suspended hotel for support", async () => {
    const { hotel, superActor } = await setup();
    await suspendHotel(await superActor(), hotel.id);
    await startSupport(await superActor(), hotel.id, REASON);
    const inside = await superActor();
    expect(inside.hotel).toMatchObject({ id: hotel.id, status: "suspended", role: "owner" });
    await expect(listManagers(inside)).resolves.toHaveLength(1);
  });
});

describe("support access", () => {
  it("needs a reason, and only the super user can use it", async () => {
    const { hotel, superActor } = await setup();
    await expect(startSupport(await superActor(), hotel.id, "")).rejects.toThrow("at least 10");
    await expect(startSupport(await superActor(), hotel.id, "too short")).rejects.toThrow("at least 10");
    await expect(startSupport(await superActor(), hotel.id, "x".repeat(501))).rejects.toThrow("under 500");
    await expect(startSupport(await superActor(), crypto.randomUUID(), REASON)).rejects.toThrow("not found");
    await expect(startSupport(await hotel.owner(), hotel.id, REASON)).rejects.toThrow("permission");
    await expect(startSupport(await hotel.manager(), hotel.id, REASON)).rejects.toThrow("permission");
    expect((await superActor()).hotel).toBeNull();
    expect(await entries(hotel.id, ["support.started"])).toEqual([]);
  });

  it("gives no access to a hotel's data without it", async () => {
    const { superActor } = await setup();
    await expect(listManagers(await superActor())).rejects.toThrow("permission");
    expect((await superActor()).permissions.size).toBe(0);
  });

  it("lets the super user act as the owner, and logs every change under their name", async () => {
    const { hotel, superUser, superActor } = await setup();
    await startSupport(await superActor(), hotel.id, REASON);
    const inside = await superActor();
    expect(inside.support).toMatchObject({ reason: REASON });
    expect(inside.hotel).toMatchObject({ id: hotel.id, role: "owner" });

    const added = await addManager(inside, { name: "Meena", email: newEmail() });
    expect(added.temporaryPassword).toBeTruthy();
    await setManagerPermissions(inside, ["booking.edit"]);
    expect((await listManagers(inside)).map((m) => m.name)).toContain("Meena");
    await endSupport(inside);

    const all = await entries(hotel.id, ["support.started", "manager.added", "manager_permissions.changed", "support.ended"]);
    // The first one is the owner adding the hotel's manager, before support began.
    expect(all[0]).toMatchObject({ action: "manager.added", support: false });
    const log = all.slice(1);
    expect(log.map((e) => e.action)).toEqual([
      "support.started",
      "manager.added",
      "manager_permissions.changed",
      "support.ended",
    ]);
    for (const entry of log) {
      expect(entry.actor_user_id).toBe(superUser.userId);
      expect(entry.support).toBe(true);
    }
    expect(log[0].after).toMatchObject({ reason: REASON });
  });

  it("ends cleanly, and the owner's own changes are never marked as support", async () => {
    const { hotel, superActor } = await setup();
    await startSupport(await superActor(), hotel.id, REASON);
    await endSupport(await superActor());
    const after = await superActor();
    expect(after.hotel).toBeNull();
    expect(after.support).toBeNull();
    await expect(listManagers(after)).rejects.toThrow("permission");
    await expect(endSupport(after)).rejects.toThrow("No hotel is open");

    await addManager(await hotel.owner(), { name: "Ravi", email: newEmail() });
    const [own] = await entries(hotel.id, ["manager.added"]);
    expect(own.support).toBe(false);
  });

  it("refuses a second hotel until the first is closed", async () => {
    const { hotel, superActor, superUser } = await setup();
    const other = await createHotel(superUser, "Other");
    await startSupport(await superActor(), hotel.id, REASON);
    await expect(startSupport(await superActor(), other.id, REASON)).rejects.toThrow("End the support");
  });

  it("is closed by logging out, and by being idle too long", async () => {
    const { hotel, superUser, superBrowser, superActor } = await setup();
    await startSupport(await superActor(), hotel.id, REASON);
    await logOut(superBrowser);
    let log = await entries(hotel.id, ["support.ended"]);
    expect(log).toHaveLength(1);
    expect(log[0]).toMatchObject({ actor_user_id: superUser.userId, support: true, after: { how: "logged out" } });

    const again = await logInAs(superUser.email, PASSWORD);
    await startSupport(await actorOf(again), hotel.id, REASON);
    await admin.query(
      "update sessions set last_seen_at = now() - interval '2 hours' where user_id = $1",
      [superUser.userId],
    );
    expect(await findActor(again)).toBeNull();
    await logInAs(superUser.email, PASSWORD);
    log = await entries(hotel.id, ["support.ended"]);
    expect(log.map((e) => e.after.how)).toEqual(["logged out", "timed out"]);
    expect((await actorOf(await logInAs(superUser.email, PASSWORD))).hotel).toBeNull();
  });

  it("does not carry over to a new login", async () => {
    const { hotel, superUser, superActor } = await setup();
    await startSupport(await superActor(), hotel.id, REASON);
    const fresh = await actorOf(await logInAs(superUser.email, PASSWORD));
    expect(fresh.hotel).toBeNull();
    expect(fresh.support).toBeNull();
  });

  it("cannot be switched on by a session of someone who is not a super user", async () => {
    const { hotel } = await setup();
    const owner = await hotel.owner();
    const supportRows = await withDb({ userId: owner.userId, hotelId: hotel.id, support: true }, (db) =>
      db.select().from(rolePermissions).where(eq(rolePermissions.role, "owner")),
    );
    // The owner is a real member, so this shows their own hotel and nothing more.
    expect(supportRows.every((r) => r.hotelId === hotel.id)).toBe(true);
    const stranger = await withDb({ userId: (await hotel.manager()).userId, hotelId: crypto.randomUUID(), support: true }, (db) =>
      db.select({ n: count() }).from(rolePermissions).then((r) => r[0]!.n),
    );
    expect(stranger).toBe(0);
  });
});
