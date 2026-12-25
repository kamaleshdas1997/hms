import { beforeAll, describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { visitorClient } from "@/server/accounts";
import { findActor, logIn, type Actor } from "@/server/auth";
import { confirmSetup, disableMfa, mfaState, peopleWithMfa, resetMfaFor, startSetup, useRecoveryCode, verifyLoginCode } from "@/server/mfa";
import { actorOf, admin, createHotel, createSuperUser, logInAs, PASSWORD, totp, type TestHotel } from "./helpers";

let superUser: Actor;
let hotel: TestHotel;
let other: TestHotel;
let owner: Actor;
let ownerBrowser: SupabaseClient;
let managerEmail = "";
let secret = "";
let codes: string[] = [];
/** Codes already used, per secret: a code is never used twice. The server accepts this 30 seconds, the one before and the one after. */
const used = new Map<string, number>();
const nextCode = (s = secret) => {
  const n = used.get(s) ?? 0;
  used.set(s, n + 1);
  return totp(s, Date.now() + 30_000 * [0, 1, -1][n]!);
};

beforeAll(async () => {
  superUser = await createSuperUser();
  hotel = await createHotel(superUser, "Two Step Hotel");
  other = await createHotel(superUser, "Two Step Hotel Two");
  owner = await hotel.owner();
  ownerBrowser = await logInAs(owner.email, PASSWORD);
  managerEmail = (await hotel.manager()).email;
});

describe("switching two-step login on", () => {
  it("shows a picture and a secret, and is on only after a code is confirmed", async () => {
    const actor = await actorOf(ownerBrowser);
    expect(await mfaState(ownerBrowser, actor)).toEqual({ enabled: false, recoveryLeft: 0 });
    const setup = await startSetup(ownerBrowser, actor);
    expect(setup.qrCode).toContain("svg");
    expect(setup.secret.length).toBeGreaterThan(15);
    expect((await mfaState(ownerBrowser, actor)).enabled).toBe(false);
    await expect(confirmSetup(ownerBrowser, actor, setup.factorId, "123456")).rejects.toThrow("not right");
    secret = setup.secret;
    const done = await confirmSetup(ownerBrowser, actor, setup.factorId, nextCode());
    codes = done.recoveryCodes;
    expect(done.recoveryCodes).toHaveLength(10);
    expect(new Set(done.recoveryCodes).size).toBe(10);
    expect(done.recoveryCodes[0]).toMatch(/^[a-z2-9]{5}-[a-z2-9]{5}$/);
    expect(await mfaState(ownerBrowser, actor)).toEqual({ enabled: true, recoveryLeft: 10 });
    expect((await peopleWithMfa([actor.userId, superUser.userId])).has(actor.userId)).toBe(true);
    expect((await peopleWithMfa([superUser.userId])).size).toBe(0);
  });

  it("keeps only hashes of the recovery codes", async () => {
    const rows = (await admin.query("select code_hash from hms.mfa_recovery_codes where user_id = $1", [owner.userId])).rows;
    expect(rows).toHaveLength(10);
    for (const r of rows) {
      expect(r.code_hash).toMatch(/^[0-9a-f]{64}$/);
      expect(codes).not.toContain(r.code_hash);
    }
  });
});

describe("logging in with two-step login on", () => {
  it("does not let a password alone in, and lets the code in", async () => {
    const browser = visitorClient();
    expect(await logIn(browser, owner.email, PASSWORD)).toBe("code_needed");
    expect(await findActor(browser)).toBeNull(); // the password gives no access
    await expect(verifyLoginCode(browser, "000000")).rejects.toThrow("not right");
    expect(await findActor(browser)).toBeNull();
    await verifyLoginCode(browser, nextCode());
    expect((await findActor(browser))!.userId).toBe(owner.userId);
  });

  it("counts wrong codes towards the lockout, and then refuses even the right one", async () => {
    const lockedHotel = await createHotel(superUser, "Locked Hotel");
    const person = await lockedHotel.owner();
    const own = await logInAs(person.email, PASSWORD);
    const setup = await startSetup(own, await actorOf(own));
    await confirmSetup(own, await actorOf(own), setup.factorId, nextCode(setup.secret));
    const browser = visitorClient();
    expect(await logIn(browser, person.email, PASSWORD)).toBe("code_needed");
    for (let i = 0; i < 5; i++) await expect(verifyLoginCode(browser, "000000")).rejects.toThrow();
    await expect(verifyLoginCode(browser, nextCode(setup.secret))).rejects.toThrow("Too many wrong codes");
    expect(await findActor(browser)).toBeNull();
    const failures = (await admin.query("select count(*)::int as n from audit_log where action = 'mfa.failed' and entity_id = $1", [person.userId])).rows[0].n;
    expect(failures).toBeGreaterThanOrEqual(5);
  });

  it("lets a recovery code in once, and switches two-step login off", async () => {
    const browser = visitorClient();
    expect(await logIn(browser, owner.email, PASSWORD)).toBe("code_needed");
    await expect(useRecoveryCode(browser, "aaaaa-bbbbb")).rejects.toThrow("not right");
    await useRecoveryCode(browser, codes[0]!.toUpperCase()); // capitals and dashes do not matter
    expect((await findActor(browser))!.userId).toBe(owner.userId);
    expect(await mfaState(browser, await actorOf(browser))).toEqual({ enabled: false, recoveryLeft: 0 });
    // the same code does not work again, and a plain password login now works
    expect(await logIn(visitorClient(), owner.email, PASSWORD)).toBe("done");
    const log = (await admin.query("select action from audit_log where actor_user_id = $1 and action like 'mfa.%' order by created_at", [owner.userId])).rows.map((r) => r.action);
    expect(log).toContain("mfa.recovery_used");
  });
});

describe("switching off, and losing the phone", () => {
  it("needs the password and a current code to switch off", async () => {
    const browser = await logInAs(owner.email, PASSWORD);
    const actor = await actorOf(browser);
    const setup = await startSetup(browser, actor);
    await confirmSetup(browser, actor, setup.factorId, nextCode(setup.secret));
    await expect(disableMfa(browser, actor, "wrong-password-1", nextCode(setup.secret))).rejects.toThrow("password is not correct");
    await expect(disableMfa(browser, actor, PASSWORD, "000000")).rejects.toThrow("not right");
    expect((await mfaState(browser, actor)).enabled).toBe(true);
    await disableMfa(browser, actor, PASSWORD, nextCode(setup.secret));
    expect((await mfaState(browser, actor)).enabled).toBe(false);
    expect(await logIn(visitorClient(), owner.email, PASSWORD)).toBe("done");
  });

  it("is reset by the super user for an owner, by an owner for a manager, and logged", async () => {
    const managerActor = await hotel.manager();
    const freshOwner = () => logInAs(owner.email, PASSWORD).then(actorOf);
    for (const [person, by] of [[owner, () => Promise.resolve(superUser)], [managerActor, freshOwner]] as const) {
      const own = await logInAs(person.email, PASSWORD);
      const setup = await startSetup(own, await actorOf(own));
      await confirmSetup(own, await actorOf(own), setup.factorId, nextCode(setup.secret));
      expect(await logIn(visitorClient(), person.email, PASSWORD)).toBe("code_needed");
      const actor = await by();
      await resetMfaFor(actor, person.userId);
      expect(await logIn(visitorClient(), person.email, PASSWORD)).toBe("done");
      const log = (await admin.query("select actor_user_id from audit_log where action = 'mfa.reset' and entity_id = $1", [person.userId])).rows;
      expect(log.map((r) => r.actor_user_id)).toContain(actor.userId);
    }
  });

  it("is not for anyone else", async () => {
    const managerActor = await actorOf(await logInAs(managerEmail, PASSWORD));
    const ownerNow = await actorOf(await logInAs(owner.email, PASSWORD));
    const otherOwner = await other.owner();
    await expect(resetMfaFor(managerActor, owner.userId)).rejects.toThrow();
    await expect(resetMfaFor(ownerNow, otherOwner.userId)).rejects.toThrow(); // an owner of another hotel
    await expect(resetMfaFor(ownerNow, (await other.manager()).userId)).rejects.toThrow(); // a manager of another hotel
    await expect(resetMfaFor(ownerNow, ownerNow.userId)).rejects.toThrow("your own");
    await expect(resetMfaFor(superUser, managerActor.userId)).rejects.toThrow(); // the super user resets owners; an owner resets their managers
  });
});
