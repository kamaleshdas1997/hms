import { createHash, randomInt, randomUUID } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { and, count, eq, isNull, ne, sql } from "drizzle-orm";
import { adminAuth, visitorClient } from "./accounts";
import { recordAudit } from "./audit";
import { assertReady, finishLogin, type Actor } from "./auth";
import { withDb } from "./db";
import { AppError, ForbiddenError } from "./errors";
import { hotelMembers, mfaRecoveryCodes, sessions } from "./schema";

const LOCKED = "Too many wrong codes. Wait a few minutes, then try again.";
const CODE = /^\d{6}$/;
const RECOVERY_COUNT = 10;
// No 0/O or 1/l/I, because people write these down and type them by hand.
const RECOVERY_ALPHABET = "abcdefghjkmnpqrstuvwxyz23456789";

const normal = (code: string) => code.toLowerCase().replace(/[\s-]/g, "");
const hash = (code: string) => createHash("sha256").update(normal(code)).digest("hex");
function newRecoveryCode(): string {
  const pick = (n: number) => Array.from({ length: n }, () => RECOVERY_ALPHABET[randomInt(RECOVERY_ALPHABET.length)]).join("");
  return `${pick(5)}-${pick(5)}`;
}

async function who(supabase: SupabaseClient): Promise<string> {
  const { data } = await supabase.auth.getClaims();
  if (!data) throw new AppError("Log in first.");
  return data.claims.sub;
}

async function assertNotLocked(userId: string): Promise<void> {
  const { rows } = await withDb({}, (db) => db.execute<{ locked: boolean }>(sql`select hms.auth_mfa_locked(${userId}::uuid) as locked`));
  if (rows[0]?.locked) throw new AppError(LOCKED);
}

/** A wrong code counts towards the same lockout as a wrong password. */
async function countFailure(userId: string): Promise<void> {
  await withDb({ userId }, (db) => recordAudit(db, { actorId: userId, action: "mfa.failed", entityType: "user", entityId: userId }));
}

async function verify(supabase: SupabaseClient, userId: string, factorId: string, code: string): Promise<void> {
  await assertNotLocked(userId);
  if (!CODE.test(code.trim())) {
    await countFailure(userId);
    throw new AppError("Enter the 6 digits from your authenticator app.");
  }
  const { error } = await supabase.auth.mfa.challengeAndVerify({ factorId, code: code.trim() });
  if (error) {
    if (error.code === "over_request_rate_limit") throw new AppError("Too many tries. Wait a minute, then try again.");
    await countFailure(userId);
    throw new AppError("That code is not right. Check the time on your phone and try the next code.");
  }
}

async function verifiedFactor(supabase: SupabaseClient): Promise<string | null> {
  const { data } = await supabase.auth.mfa.listFactors();
  return data?.totp.find((f) => f.status === "verified")?.id ?? null;
}

export interface MfaState { enabled: boolean; recoveryLeft: number }

export async function mfaState(supabase: SupabaseClient, actor: Actor): Promise<MfaState> {
  assertReady(actor);
  const enabled = (await verifiedFactor(supabase)) !== null;
  const left = enabled ? (await withDb({ userId: actor.userId }, (db) => db.select({ n: count() }).from(mfaRecoveryCodes).where(isNull(mfaRecoveryCodes.usedAt))))[0]!.n : 0;
  return { enabled, recoveryLeft: left };
}

/** Starts switching on: a secret and a picture to scan. Nothing is on until a code is confirmed. */
export async function startSetup(supabase: SupabaseClient, actor: Actor): Promise<{ factorId: string; qrCode: string; secret: string }> {
  assertReady(actor);
  if (await verifiedFactor(supabase)) throw new AppError("Two-step login is already on.");
  // An earlier setup that was never finished is thrown away.
  const { data: factors } = await supabase.auth.mfa.listFactors();
  for (const f of factors?.all ?? []) if (f.status === "unverified") await supabase.auth.mfa.unenroll({ factorId: f.id });
  const { data, error } = await supabase.auth.mfa.enroll({ factorType: "totp", friendlyName: `Authenticator ${new Date().toISOString().slice(0, 10)}-${randomUUID().slice(0, 4)}`, issuer: "Hotel app" });
  if (error || !data) throw new AppError("Two-step login could not be started. Try again.");
  return { factorId: data.id, qrCode: data.totp.qr_code, secret: data.totp.secret };
}

/** Confirms one code, switches two-step login on, and returns recovery codes. They are shown once; only hashes are kept. */
export async function confirmSetup(supabase: SupabaseClient, actor: Actor, factorId: string, code: string): Promise<{ recoveryCodes: string[] }> {
  assertReady(actor);
  await verify(supabase, actor.userId, factorId, code);
  const codes = Array.from({ length: RECOVERY_COUNT }, newRecoveryCode);
  await withDb({ userId: actor.userId }, async (db) => {
    await db.delete(mfaRecoveryCodes);
    await db.insert(mfaRecoveryCodes).values(codes.map((c) => ({ id: randomUUID(), userId: actor.userId, codeHash: hash(c) })));
    // Other logins began before the code was asked for, so they end here.
    await db.delete(sessions).where(and(eq(sessions.userId, actor.userId), ne(sessions.id, actor.sessionId)));
    await recordAudit(db, { actorId: actor.userId, action: "mfa.enabled", entityType: "user", entityId: actor.userId });
  });
  await supabase.auth.signOut({ scope: "others" });
  return { recoveryCodes: codes };
}

/** The second step of logging in: the code from the app. The app session starts only when it is right. */
export async function verifyLoginCode(supabase: SupabaseClient, code: string): Promise<void> {
  const userId = await who(supabase);
  const factorId = await verifiedFactor(supabase);
  if (!factorId) throw new AppError("Log in with your password first.");
  await verify(supabase, userId, factorId, code);
  await finishLogin(supabase);
}

/**
 * A recovery code in place of the app's code. Each works once. Using one switches two-step login off, because the app is
 * lost: the person sets it up again from their account page.
 */
export async function useRecoveryCode(supabase: SupabaseClient, code: string): Promise<void> {
  const userId = await who(supabase);
  await assertNotLocked(userId);
  const used = await withDb({ userId }, async (db) => {
    const { rowCount } = await db.update(mfaRecoveryCodes).set({ usedAt: new Date() }).where(and(eq(mfaRecoveryCodes.codeHash, hash(code)), isNull(mfaRecoveryCodes.usedAt)));
    return rowCount === 1;
  });
  if (!used) {
    await countFailure(userId);
    throw new AppError("That recovery code is not right, or it was used already.");
  }
  await removeFactors(userId);
  await withDb({ userId }, async (db) => {
    await db.delete(mfaRecoveryCodes);
    await recordAudit(db, { actorId: userId, action: "mfa.recovery_used", entityType: "user", entityId: userId });
  });
  await finishLogin(supabase);
}

async function removeFactors(userId: string): Promise<void> {
  const { data } = await adminAuth().mfa.listFactors({ userId });
  for (const f of data?.factors ?? []) await adminAuth().mfa.deleteFactor({ id: f.id, userId });
}

/** Switching off needs the password and a current code. */
export async function disableMfa(supabase: SupabaseClient, actor: Actor, password: string, code: string): Promise<void> {
  assertReady(actor);
  const factorId = await verifiedFactor(supabase);
  if (!factorId) throw new AppError("Two-step login is not on.");
  const check = visitorClient();
  const { error } = await check.auth.signInWithPassword({ email: actor.email, password });
  await check.auth.signOut({ scope: "local" });
  if (error) throw new AppError("The password is not correct.");
  await verify(supabase, actor.userId, factorId, code);
  const { error: off } = await supabase.auth.mfa.unenroll({ factorId });
  if (off) throw new AppError("Two-step login could not be switched off. Try again.");
  await withDb({ userId: actor.userId }, async (db) => {
    await db.delete(mfaRecoveryCodes);
    await recordAudit(db, { actorId: actor.userId, action: "mfa.disabled", entityType: "user", entityId: actor.userId });
  });
}

/**
 * For someone who lost their phone: removes their authenticator so they can log in with their password and set it up
 * again. The super user can do it for owners, an owner for the managers of their hotel. It is logged.
 */
export async function resetMfaFor(actor: Actor, targetUserId: string): Promise<void> {
  assertReady(actor);
  if (targetUserId === actor.userId) throw new AppError("Use your account page to change your own two-step login.");
  const hotelId = actor.hotel?.id ?? null;
  const allowed = await withDb({ userId: actor.userId, hotelId }, async (db) => {
    if (actor.isSuperUser && !actor.support) return (await db.select({ n: count() }).from(hotelMembers).where(and(eq(hotelMembers.userId, targetUserId), eq(hotelMembers.role, "owner"), isNull(hotelMembers.removedAt))))[0]!.n > 0;
    if (!actor.hotel || actor.hotel.role !== "owner") return false;
    return (await db.select({ n: count() }).from(hotelMembers).where(and(eq(hotelMembers.hotelId, actor.hotel.id), eq(hotelMembers.userId, targetUserId), eq(hotelMembers.role, "manager"), isNull(hotelMembers.removedAt))))[0]!.n > 0;
  });
  if (!allowed) throw new ForbiddenError();
  await removeFactors(targetUserId);
  await withDb({ userId: actor.userId, hotelId }, (db) =>
    recordAudit(db, { actorId: actor.userId, hotelId, action: "mfa.reset", entityType: "user", entityId: targetUserId, after: { by: actor.isSuperUser ? "super user" : "owner" } }),
  );
}

/**
 * Which of these people have two-step login on, for the screens that offer a reset. Supabase keeps the factors and has no
 * call for many people at once, so this asks once per person, all together, and never twice for the same person. It is a call to
 * another service, not a query, and the screens that use it list one hotel's managers or the hotels' owners.
 */
export async function peopleWithMfa(ids: string[]): Promise<Set<string>> {
  const people = [...new Set(ids)];
  if (people.length === 0) return new Set();
  const found = await Promise.all(people.map(async (id) => ((await adminAuth().mfa.listFactors({ userId: id })).data?.factors ?? []).some((f) => f.status === "verified") ? id : null));
  return new Set(found.filter((id): id is string => id !== null));
}
