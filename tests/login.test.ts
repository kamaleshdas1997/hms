import { describe, expect, it } from "vitest";
import { visitorClient, withNewAccount } from "@/server/accounts";
import { changePassword, findActor, logOut } from "@/server/auth";
import { withDb } from "@/server/db";
import { rolePermissions } from "@/server/schema";
import { listHotels, onboardHotel } from "@/server/hotels";
import { getManagerPermissions } from "@/server/manager-permissions";
import { addManager, listManagers } from "@/server/staff";
import { actorOf, admin, createHotel, createSuperUser, firstLogin, logInAs, newEmail, newSchemaName, PASSWORD } from "./helpers";

const WRONG = "The email or password is not correct.";

async function newOwner() {
  const hotel = await onboardHotel(await createSuperUser(), {
    hotelName: "Sea View",
    schemaName: newSchemaName(),
    planCode: "starter",
    owner: { kind: "new", name: "Asha", email: newEmail() },
  });
  return { hotelId: hotel.hotelId, email: hotel.ownerEmail, password: hotel.temporaryPassword! };
}

describe("login", () => {
  it("gives the same message for a wrong email and a wrong password", async () => {
    const { email } = await newOwner();
    await expect(logInAs(email, "wrong-password-1")).rejects.toThrow(WRONG);
    await expect(logInAs(newEmail(), "wrong-password-1")).rejects.toThrow(WRONG);
    await expect(logInAs("not an email", "x")).rejects.toThrow(WRONG);
  });

  it("ignores letter case and spaces around the email", async () => {
    const { email, password } = await newOwner();
    await expect(logInAs(` ${email.toUpperCase()} `, password)).resolves.toBeTruthy();
  });

  it("refuses public sign-up", async () => {
    const { error } = await visitorClient().auth.signUp({ email: newEmail(), password: PASSWORD });
    expect(error?.code).toBe("signup_disabled");
  });

  it("refuses a Supabase login that nobody added to the app", async () => {
    const email = newEmail();
    const password = await withNewAccount(email, "", async (a) => a.temporaryPassword);
    await expect(logInAs(email, password)).rejects.toThrow(WRONG);
  });

  it("does not accept a Supabase login that skipped the app's login", async () => {
    const { email } = await createSuperUser();
    const browser = visitorClient();
    const { error } = await browser.auth.signInWithPassword({ email, password: PASSWORD });
    expect(error).toBeNull();
    expect(await findActor(browser)).toBeNull();
  });

  it("ends at logout", async () => {
    const browser = await logInAs((await createSuperUser()).email, PASSWORD);
    await logOut(browser);
    expect(await findActor(browser)).toBeNull();
  });

  it("ends after 30 idle minutes, and use keeps it alive", async () => {
    const browser = await logInAs((await createSuperUser()).email, PASSWORD);
    const { sessionId } = await actorOf(browser);
    const idle = (minutes: number) =>
      admin.query("update sessions set last_seen_at = now() - make_interval(mins => $1) where id = $2", [minutes, sessionId]);
    await idle(29);
    expect(await findActor(browser)).not.toBeNull();
    const { rows } = await admin.query("select last_seen_at > now() - interval '1 minute' as fresh from sessions where id = $1", [sessionId]);
    expect(rows[0].fresh).toBe(true);
    await idle(31);
    expect(await findActor(browser)).toBeNull();
  });
});

describe("password change at first login", () => {
  const BLOCKED = "Change your password first.";

  it("blocks the owner from everything until it is done", async () => {
    const { email, password } = await newOwner();
    const browser = await logInAs(email, password);
    const actor = await actorOf(browser);
    expect(actor).toMatchObject({ mustChangePassword: true, hotel: null });
    await expect(listManagers(actor)).rejects.toThrow(BLOCKED);
    await expect(getManagerPermissions(actor)).rejects.toThrow(BLOCKED);

    await changePassword(browser, actor, password, PASSWORD);
    const after = await actorOf(browser);
    expect(after.mustChangePassword).toBe(false);
    await expect(listManagers(after)).resolves.toEqual([]);
    await expect(logInAs(email, password)).rejects.toThrow(WRONG);
    await expect(logInAs(email, PASSWORD)).resolves.toBeTruthy();
  });

  it("applies to managers and super users too", async () => {
    const superUser = await createSuperUser();
    const hotel = await createHotel(superUser);
    const added = await addManager(await hotel.owner(), { name: "Ravi", email: newEmail() });
    const manager = await actorOf(await logInAs(added.email, added.temporaryPassword!));
    expect(manager.mustChangePassword).toBe(true);

    await admin.query("update users set must_change_password = true where id = $1", [superUser.userId]);
    const again = await actorOf(await logInAs(superUser.email, PASSWORD));
    await expect(listHotels(again)).rejects.toThrow(BLOCKED);
  });

  it("still applies after changing the password straight in Supabase", async () => {
    const { email, password } = await newOwner();
    const browser = await logInAs(email, password);
    const { error } = await browser.auth.updateUser({ password: PASSWORD });
    expect(error).toBeNull();
    expect(await actorOf(browser)).toMatchObject({ mustChangePassword: true, hotel: null });
  });

  it("is enforced by the database even if the app forgets", async () => {
    const { hotelId, email, password } = await newOwner();
    const { userId } = await actorOf(await logInAs(email, password));
    expect(await withDb({ userId, hotelId }, (db) => db.select().from(rolePermissions))).toEqual([]);
  });

  it("refuses the temporary password, a weak password and a wrong current password", async () => {
    const { email, password } = await newOwner();
    const browser = await logInAs(email, password);
    const actor = await actorOf(browser);
    const change = (current: string, next: string) => changePassword(browser, actor, current, next);
    await expect(change(password, password)).rejects.toThrow("different");
    await expect(change(password, "short1")).rejects.toThrow("at least 10");
    await expect(change(password, "onlyletters")).rejects.toThrow("a number");
    await expect(change("not-the-password-1", PASSWORD)).rejects.toThrow("current password");
    expect((await actorOf(browser)).mustChangePassword).toBe(true);
  });

  it("ends the person's other sessions", async () => {
    const { email, password } = await newOwner();
    const other = await logInAs(email, password);
    const current = await firstLogin(email, password);
    expect(await findActor(other)).toBeNull();
    expect(await findActor(current)).not.toBeNull();
  });
});
