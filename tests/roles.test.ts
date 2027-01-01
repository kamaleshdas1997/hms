import { beforeAll, describe, expect, it } from "vitest";
import { findActor, selectHotel, type Actor } from "@/server/auth";
import { getOnboardingChoices, listHotels, onboardHotel } from "@/server/hotels";
import { getManagerPermissions, resetManagerPermissions, setManagerPermissions } from "@/server/manager-permissions";
import { addManager, listManagers, removeManager } from "@/server/staff";
import { PERMISSIONS } from "@/shared/permissions";
import { admin, createHotel, createSuperUser, newEmail, newSchemaName, type TestHotel } from "./helpers";

const NO = "You do not have permission to do this.";
const OFF_FOR_MANAGERS = ["bill.credit_note", "hotel.edit", "payment.refund", "report.view", "room.edit", "staff.manage"];
const codes = PERMISSIONS.map((p) => p.code).sort();

let superUser: Actor;
let hotel: TestHotel;
beforeAll(async () => {
  superUser = await createSuperUser();
  hotel = await createHotel(superUser);
});

describe("permission catalog", () => {
  it("has the same 14 permissions in the code and the database", async () => {
    const { rows } = await admin.query("select code from permissions");
    expect(rows.map((r) => r.code).sort()).toEqual(codes);
    expect(codes).toHaveLength(14);
  });

  it("gives a new hotel the default owner and manager sets", async () => {
    expect([...(await hotel.owner()).permissions].sort()).toEqual(codes);
    expect([...(await hotel.manager()).permissions].sort()).toEqual(
      codes.filter((c) => !OFF_FOR_MANAGERS.includes(c)),
    );
  });
});

describe("super user area", () => {
  const input = () => ({
    hotelName: "Nope",
    schemaName: newSchemaName(),
    planCode: "trial",
    owner: { kind: "new" as const, name: "Nope", email: newEmail() },
  });

  it("is refused to owners and managers", async () => {
    for (const actor of [await hotel.owner(), await hotel.manager()]) {
      await expect(listHotels(actor)).rejects.toThrow(NO);
      await expect(getOnboardingChoices(actor)).rejects.toThrow(NO);
      await expect(onboardHotel(actor, input())).rejects.toThrow(NO);
    }
  });

  it("lists hotels with owner, plan and status", async () => {
    const owner = await hotel.owner();
    const listed = (await listHotels(superUser)).find((h) => h.id === hotel.id);
    expect(listed).toMatchObject({ plan: "Pro", status: "active", timeZone: "Asia/Kolkata" });
    expect(listed?.owners).toContain(owner.email);
  });

  it("offers the five plans", async () => {
    const { plans } = await getOnboardingChoices(superUser);
    expect(plans.map((p) => p.name)).toEqual(["Trial", "Starter", "Growth", "Pro", "Enterprise"]);
  });

  it("creates nothing when one part fails", async () => {
    const taken = (await hotel.owner()).email;
    // Only the hotels this test could add: other test files create hotels at the same time.
    const count = () => admin.query("select count(*) from hotels where name in ($1, 'X')", [input().hotelName]);
    const before = await count();
    const owner = { kind: "new" as const, name: "Copy", email: taken };
    await expect(onboardHotel(superUser, { ...input(), owner })).rejects.toThrow("already has an account");
    const email = newEmail();
    await expect(
      onboardHotel(superUser, { hotelName: "X", schemaName: newSchemaName(), planCode: "gold", owner: { kind: "new", name: "X", email } }),
    ).rejects.toThrow("Choose a plan");
    expect((await count()).rows).toEqual(before.rows);
    expect((await admin.query("select 1 from users where email = $1", [email])).rowCount).toBe(0);
    // The login in Supabase is gone too, so the same email works the next time.
    const retry = { ...input(), schemaName: newSchemaName(), owner: { kind: "new" as const, name: "X", email } };
    await expect(onboardHotel(superUser, retry)).resolves.toMatchObject({ ownerEmail: email });
  });

  it("does not accept a manager as an existing owner", async () => {
    const owner = { kind: "existing" as const, userId: hotel.managerId };
    await expect(onboardHotel(superUser, { ...input(), owner })).rejects.toThrow("Choose an owner");
  });

  it("lets one login own several hotels and switch between them", async () => {
    const own = await createHotel(superUser, "A First");
    const { userId } = await own.owner();
    const second = await onboardHotel(superUser, { ...input(), schemaName: newSchemaName(), hotelName: "B Second", owner: { kind: "existing", userId } });
    expect(second.temporaryPassword).toBeNull();
    expect((await own.owner()).hotel?.id).toBe(own.id);
    await selectHotel(await own.owner(), second.hotelId);
    expect((await own.owner()).hotel?.id).toBe(second.hotelId);
    expect(await listManagers(await own.owner())).toEqual([]);
    await expect(selectHotel(await own.owner(), hotel.id)).rejects.toThrow(NO);
  });
});

describe("managers", () => {
  it("cannot manage staff or permissions by default", async () => {
    const manager = await hotel.manager();
    await expect(listManagers(manager)).rejects.toThrow(NO);
    await expect(addManager(manager, { name: "X", email: newEmail() })).rejects.toThrow(NO);
    await expect(removeManager(manager, manager.userId)).rejects.toThrow(NO);
    await expect(getManagerPermissions(manager)).rejects.toThrow(NO);
    await expect(setManagerPermissions(manager, codes)).rejects.toThrow(NO);
    await expect(resetManagerPermissions(manager)).rejects.toThrow(NO);
  });

  it("lose access from their next action when removed, and can come back", async () => {
    const own = await createHotel(superUser);
    const { email } = await own.manager();
    await removeManager(await own.owner(), own.managerId);
    const removed = await findActor(own.managerBrowser);
    expect(removed).toMatchObject({ hotel: null, hotels: [] });
    expect(removed?.permissions.size).toBe(0);
    expect(await listManagers(await own.owner())).toEqual([]);

    const restored = await addManager(await own.owner(), { name: "Back", email });
    expect(restored.temporaryPassword).toBeNull();
    expect((await own.manager()).hotel?.id).toBe(own.id);
  });

  it("cannot be added with an email that another hotel's login uses", async () => {
    const other = await createHotel(superUser);
    const { email } = await other.manager();
    await expect(addManager(await hotel.owner(), { name: "X", email })).rejects.toThrow("already in use");
  });
});

describe("manager permissions page", () => {
  it("changes what managers can do from their next action", async () => {
    const own = await createHotel(superUser);
    const defaults = await getManagerPermissions(await own.owner());
    await setManagerPermissions(await own.owner(), ["booking.edit", "staff.manage"]);
    const manager = await own.manager();
    expect([...manager.permissions].sort()).toEqual(["booking.edit", "staff.manage"]);
    await expect(addManager(manager, { name: "New", email: newEmail() })).resolves.toBeTruthy();

    // Being allowed to manage staff does not let a manager raise their own access.
    await expect(setManagerPermissions(manager, codes)).rejects.toThrow(NO);
    await expect(removeManager(manager, manager.userId)).rejects.toThrow("remove yourself");
    await expect(removeManager(manager, (await own.owner()).userId)).rejects.toThrow("no longer");

    await resetManagerPermissions(await own.owner());
    expect(await getManagerPermissions(await own.owner())).toEqual(defaults);
  });

  it("never gives reports or an unknown permission to a manager", async () => {
    const owner = await hotel.owner();
    await expect(setManagerPermissions(owner, ["report.view"])).rejects.toThrow("cannot be given");
    await expect(setManagerPermissions(owner, ["made.up"])).rejects.toThrow("cannot be given");
    await expect(
      admin.query("insert into role_permissions values ($1, 'manager', 'report.view')", [hotel.id]),
    ).rejects.toThrow("reports_are_owner_only");
  });

  it("does not change other hotels", async () => {
    const other = await createHotel(superUser);
    const before = await getManagerPermissions(await other.owner());
    await setManagerPermissions(await hotel.owner(), []);
    expect(await getManagerPermissions(await other.owner())).toEqual(before);
  });
});
