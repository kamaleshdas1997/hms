import { describe, expect, it } from "vitest";
import { OWNER_MUST_KEEP, getDefaults, setDefaults } from "@/server/default-permissions";
import { eq } from "drizzle-orm";
import { withDb } from "@/server/db";
import { defaultRolePermissions } from "@/server/schema";
import { setManagerPermissions, getManagerPermissions, resetManagerPermissions } from "@/server/manager-permissions";
import { PERMISSIONS, type Permission } from "@/shared/permissions";
import { admin, createHotel, createSuperUser } from "../helpers";

const ALL = PERMISSIONS.map((p) => p.code) as Permission[];

describe("default permissions", () => {
  it("start as the plan says", async () => {
    const superUser = await createSuperUser();
    const defaults = await getDefaults(superUser);
    expect(defaults.owner).toEqual([...ALL].sort());
    expect(defaults.manager).toEqual(
      ALL.filter((c) => !["payment.refund", "bill.credit_note", "room.edit", "hotel.edit", "staff.manage", "report.view"].includes(c)).sort(),
    );
  });

  it("apply to new hotels and to Reset to default, and leave existing hotels alone", async () => {
    const superUser = await createSuperUser();
    const before = await getDefaults(superUser);
    const old = await createHotel(superUser, "Old");
    const oldBefore = await getManagerPermissions(await old.owner());

    const wanted = [...before.manager.filter((c) => c !== "guest.view_id"), "payment.refund" as const];
    await setDefaults(superUser, "manager", wanted);
    expect((await getDefaults(superUser)).manager).toEqual([...wanted].sort());

    expect(await getManagerPermissions(await old.owner())).toEqual(oldBefore); // not silently changed
    const fresh = await createHotel(superUser, "New");
    expect(await getManagerPermissions(await fresh.owner())).toEqual([...wanted].sort());
    expect((await fresh.manager()).permissions.has("payment.refund")).toBe(true);
    expect((await fresh.manager()).permissions.has("guest.view_id")).toBe(false);

    await setManagerPermissions(await old.owner(), ["booking.edit"]);
    await resetManagerPermissions(await old.owner()); // reads the new defaults
    expect(await getManagerPermissions(await old.owner())).toEqual([...wanted].sort());
  });

  it("can change the owner's set, but owners keep staff and reports", async () => {
    const superUser = await createSuperUser();
    const before = (await getDefaults(superUser)).owner;
    await setDefaults(superUser, "owner", before.filter((c) => c !== "hotel.edit"));
    const hotel = await createHotel(superUser, "Owner set");
    expect((await hotel.owner()).permissions.has("hotel.edit")).toBe(false);
    expect((await hotel.owner()).permissions.has("staff.manage")).toBe(true);
    for (const keep of OWNER_MUST_KEEP) {
      await expect(
        setDefaults(superUser, "owner", before.filter((c) => c !== keep)),
      ).rejects.toThrow("Owners must keep");
    }
    await setDefaults(superUser, "owner", before);
  });

  it("never gives a manager reports, and refuses unknown permissions", async () => {
    const superUser = await createSuperUser();
    await expect(setDefaults(superUser, "manager", ["booking.edit", "report.view"])).rejects.toThrow("cannot be given");
    await expect(setDefaults(superUser, "manager", ["booking.edit", "made.up"])).rejects.toThrow("Choose from");
    expect((await getDefaults(superUser)).manager).not.toContain("report.view");
    // The database refuses it too, whatever the app does.
    await expect(
      admin.query("insert into default_role_permissions (role, permission) values ('manager', 'report.view')"),
    ).rejects.toThrow("reports_are_owner_only");
  });

  it("is for the super user only, in the app and in the database", async () => {
    const superUser = await createSuperUser();
    const hotel = await createHotel(superUser, "Guarded");
    const owner = await hotel.owner();
    await expect(getDefaults(owner)).rejects.toThrow("permission");
    await expect(setDefaults(owner, "manager", [])).rejects.toThrow("permission");
    await expect(setDefaults(await hotel.manager(), "manager", [])).rejects.toThrow("permission");

    const attempt = (db: Parameters<Parameters<typeof withDb>[1]>[0]) =>
      db.delete(defaultRolePermissions).where(eq(defaultRolePermissions.role, "manager"));
    await withDb({ userId: owner.userId, hotelId: hotel.id }, attempt);
    expect((await getDefaults(superUser)).manager.length).toBeGreaterThan(0);
    await expect(
      withDb({ userId: owner.userId, hotelId: hotel.id }, (db) =>
        db.insert(defaultRolePermissions).values([{ role: "manager", permission: "payment.refund" }]),
      ),
    ).rejects.toThrow();
  });

  it("writes each change to the audit log, and nothing when nothing changed", async () => {
    const superUser = await createSuperUser();
    const before = (await getDefaults(superUser)).manager;
    const wanted = before.filter((c) => c !== "room.status");
    await setDefaults(superUser, "manager", wanted);
    await setDefaults(superUser, "manager", wanted); // same again
    await setDefaults(superUser, "manager", before);
    const { rows } = await admin.query(
      `select actor_user_id, hotel_id, entity_id, support, before, after from audit_log
       where action = 'defaults.changed' and actor_user_id = $1 order by created_at, id`,
      [superUser.userId],
    );
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ actor_user_id: superUser.userId, hotel_id: null, entity_id: "manager", support: false });
    expect(rows[0].before.permissions).toEqual(before);
    expect(rows[0].after.permissions).toEqual([...wanted].sort());
    expect(rows[1].after.permissions).toEqual(before);
  });
});
