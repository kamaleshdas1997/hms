import { peopleWithMfa } from "./mfa";
import { randomUUID } from "node:crypto";
import { and, asc, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { termsOf } from "@/shared/plans";
import { onboardHotelSchema, type OnboardHotel } from "@/shared/validation";
import { insertPerson, withNewAccount } from "./accounts";
import { recordAudit } from "./audit";
import { assertSuperUser, recordSupportEnd, scopeOf, type Actor } from "./auth";
import { withDb, type Db } from "./db";
import { AppError } from "./errors";
import { HOTEL_CREATION_LOCK, provisionHotelSchema } from "./provision";
import { defaultRolePermissions, hotelMembers, hotels, plans, rolePermissions, sessions, subscriptionChanges, subscriptions, users, type HotelStatus } from "./schema";
import { hotelProfileSchema, type HotelProfile } from "@/shared/hotel-profile";

export interface HotelSummary {
  id: string;
  name: string;
  status: HotelStatus;
  timeZone: string;
  /** The hotel's own schema in the database. */
  schemaName: string;
  createdAt: Date;
  plan: string;
  owners: string;
  ownerList: { id: string; name: string; hasTwoStep: boolean }[];
}

export async function listHotels(actor: Actor): Promise<HotelSummary[]> {
  assertSuperUser(actor);
  const { rows, planOf, owners } = await withDb({ userId: actor.userId }, async (db) => {
    const rows = await db.select().from(hotels).where(isNull(hotels.deletedAt)).orderBy(desc(hotels.createdAt), asc(hotels.id));
    const ids = rows.map((h) => h.id);
    if (!ids.length) return { rows, planOf: new Map<string, string>(), owners: [] };
    // One query for the plans and one for the owners, however many hotels there are.
    const planRows = await db.select({ hotelId: subscriptions.hotelId, name: plans.name }).from(subscriptions).innerJoin(plans, eq(plans.code, subscriptions.planCode)).where(inArray(subscriptions.hotelId, ids));
    const owners = await db
      .select({ hotelId: hotelMembers.hotelId, id: users.id, name: users.name, email: users.email })
      .from(hotelMembers).innerJoin(users, eq(users.id, hotelMembers.userId))
      .where(and(inArray(hotelMembers.hotelId, ids), eq(hotelMembers.role, "owner"), isNull(hotelMembers.removedAt)))
      .orderBy(asc(users.name), asc(users.id));
    return { rows, planOf: new Map(planRows.map((p) => [p.hotelId, p.name])), owners };
  });
  const twoStep = await peopleWithMfa(owners.map((o) => o.id));
  return rows.map(({ id, name, status, timeZone, schemaName, createdAt }) => {
    const mine = owners.filter((o) => o.hotelId === id);
    return {
      id, name, status, timeZone, schemaName, createdAt,
      plan: planOf.get(id) ?? "No",
      owners: mine.map((o) => `${o.name} (${o.email})`).join(", "),
      ownerList: mine.map((o) => ({ id: o.id, name: o.name, hasTwoStep: twoStep.has(o.id) })),
    };
  });
}

export interface OnboardingChoices {
  plans: { code: string; name: string; pricePaise: number | null; trialDays: number | null }[];
  owners: { id: string; name: string; email: string }[];
}

export async function getOnboardingChoices(actor: Actor): Promise<OnboardingChoices> {
  assertSuperUser(actor);
  return withDb({ userId: actor.userId }, async (db) => ({
    plans: await db.select({ code: plans.code, name: plans.name, pricePaise: plans.pricePaise, trialDays: plans.trialDays }).from(plans).orderBy(asc(plans.sortOrder)),
    owners: await db
      .selectDistinct({ id: users.id, name: users.name, email: users.email })
      .from(users).innerJoin(hotelMembers, eq(hotelMembers.userId, users.id))
      .where(and(eq(hotelMembers.role, "owner"), isNull(hotelMembers.removedAt)))
      .orderBy(asc(users.name), asc(users.id)),
  }));
}

export interface OnboardedHotel {
  hotelId: string;
  hotelName: string;
  schemaName: string;
  ownerEmail: string;
  /** Shown once. Null when an existing owner was chosen. */
  temporaryPassword: string | null;
  /** False when the hotel was saved but its schema could not be made yet: "Finish setting up" tries again. */
  ready: boolean;
  problem?: string;
}

/**
 * Creates the hotel, owner, plan and default permissions together, or nothing at all. The hotel is saved as `provisioning`; then its own
 * schema is made from the hotel migrations, and only then does it open. If making the schema fails the hotel stays as it is and
 * `provisionHotel` can be run again.
 */
export async function onboardHotel(actor: Actor, input: OnboardHotel): Promise<OnboardedHotel> {
  assertSuperUser(actor);
  const parsed = onboardHotelSchema.safeParse(input);
  if (!parsed.success) throw new AppError(parsed.error.issues[0]!.message);
  const { hotelName, planCode, owner, schemaName } = parsed.data;
  const hotelId = randomUUID();

  const save = (ownerId: string, temporaryPassword: string | null) =>
    withDb({ userId: actor.userId, hotelId }, async (db) => {
      // One hotel at a time is made, with provisionHotelSchema: its schema takes locks on the tables every hotel points to.
      await db.execute(sql`select pg_advisory_xact_lock(${HOTEL_CREATION_LOCK})`);
      const [plan] = await db.select().from(plans).where(eq(plans.code, planCode)).limit(1);
      if (!plan) throw new AppError("Choose a plan from the list.");
      // The name is checked here and again by the database (a unique name, and a schema that does not exist yet).
      if ((await db.select({ id: hotels.id }).from(hotels).where(eq(hotels.schemaName, schemaName)).limit(1))[0]) throw new AppError("Another hotel already uses that schema name. Choose a different one.");
      if ((await db.execute(sql`select 1 from pg_namespace where nspname = ${schemaName}`)).rows.length) throw new AppError("That name is already a schema in the database. Choose a different one.");

      let ownerEmail: string;
      if (owner.kind === "new") {
        await insertPerson(db, ownerId, owner);
        ownerEmail = owner.email;
      } else {
        const [found] = await db
          .selectDistinct({ email: users.email })
          .from(users).innerJoin(hotelMembers, eq(hotelMembers.userId, users.id))
          .where(and(eq(users.id, ownerId), eq(hotelMembers.role, "owner"), isNull(hotelMembers.removedAt)));
        if (!found) throw new AppError("Choose an owner from the list.");
        ownerEmail = found.email;
      }

      await db.insert(hotels).values({ id: hotelId, name: hotelName, schemaName, status: "provisioning" });
      await db.insert(subscriptions).values({
        hotelId, planCode, trialEndsAt: plan.trialDays ? new Date(Date.now() + plan.trialDays * 86_400_000) : null,
      });
      // The plan's history starts here, with the terms as they are today.
      await db.insert(subscriptionChanges).values({
        id: randomUUID(), hotelId, planCode, startsOn: new Date().toISOString().slice(0, 10),
        terms: termsOf({ code: plan.code, name: plan.name, pricePaise: plan.pricePaise, trialDays: plan.trialDays, roomLimit: plan.roomLimit, staffLimit: plan.staffLimit, reportMonths: plan.reportMonths, features: plan.features, graceDays: plan.graceDays }, { pricePaise: null, roomLimit: null, staffLimit: null, reportMonths: null }),
        note: "Hotel onboarded", changedBy: actor.userId,
      });
      await db.insert(hotelMembers).values({ hotelId, userId: ownerId, role: "owner" });
      const defaults = await db.select().from(defaultRolePermissions);
      if (defaults.length) await db.insert(rolePermissions).values(defaults.map((d) => ({ hotelId, role: d.role, permission: d.permission })));
      await recordAudit(db, {
        actorId: actor.userId,
        hotelId,
        action: "hotel.onboarded",
        entityType: "hotel",
        entityId: hotelId,
        after: { name: hotelName, plan: planCode, schema: schemaName, ownerId, newOwner: owner.kind === "new" },
      });
      return { ownerEmail, temporaryPassword };
    });

  const saved = owner.kind === "existing"
    ? await save(owner.userId, null)
    : await withNewAccount(
        owner.email,
        "This email already has an account. If they own another hotel, pick them as an existing owner.",
        ({ userId, temporaryPassword }) => save(userId, temporaryPassword),
      );
  // After the hotel and the login are kept for good: a schema that cannot be made yet must not undo them.
  const result: OnboardedHotel = { hotelId, hotelName, schemaName, ownerEmail: saved.ownerEmail, temporaryPassword: saved.temporaryPassword, ready: true };
  try {
    await provisionHotelSchema(hotelId, schemaName);
  } catch (error) {
    result.ready = false;
    result.problem = error instanceof AppError ? error.message : "The hotel's schema could not be made.";
    console.error(`Hotel ${hotelId}: its schema could not be made.`, error instanceof Error ? error.message : error);
  }
  return result;
}

/** Makes the schema of a hotel that was saved but not opened. Safe to run again. */
export async function provisionHotel(actor: Actor, hotelId: string): Promise<void> {
  assertSuperUser(actor);
  const [hotel] = await withDb({ userId: actor.userId, hotelId }, (db) => db.select({ schemaName: hotels.schemaName, status: hotels.status }).from(hotels).where(and(eq(hotels.id, hotelId), isNull(hotels.deletedAt))).limit(1));
  if (!hotel) throw new AppError("This hotel was not found.");
  if (hotel.status !== "provisioning") throw new AppError("This hotel is already set up.");
  await provisionHotelSchema(hotelId, hotel.schemaName);
  await withDb({ userId: actor.userId, hotelId }, (db) => recordAudit(db, { actorId: actor.userId, hotelId, action: "hotel.schema_created", entityType: "hotel", entityId: hotelId, after: { schema: hotel.schemaName } }));
}

// -------------------------------------------------- suspending and support access

const reasonSchema = (min: number) =>
  z
    .string()
    .trim()
    .min(min, min ? `Give a reason of at least ${min} characters.` : "")
    .max(500, "Keep the reason under 500 characters.");

async function findLiveHotel(db: Db, hotelId: string) {
  const [hotel] = await db.select().from(hotels).where(and(eq(hotels.id, hotelId), isNull(hotels.deletedAt))).limit(1);
  if (!hotel) throw new AppError("This hotel was not found.");
  return hotel;
}

async function setHotelStatus(
  actor: Actor,
  hotelId: string,
  status: Exclude<HotelStatus, "provisioning">,
  reason: string,
): Promise<void> {
  assertSuperUser(actor);
  const parsed = reasonSchema(0).safeParse(reason);
  if (!parsed.success) throw new AppError(parsed.error.issues[0]!.message);
  await withDb({ userId: actor.userId, hotelId }, async (db) => {
    const hotel = await findLiveHotel(db, hotelId);
    if (hotel.status === "provisioning") throw new AppError("This hotel is not set up yet. Finish setting it up first.");
    if (hotel.status === status) {
      throw new AppError(status === "suspended" ? "This hotel is already suspended." : "This hotel is not suspended.");
    }
    await db.update(hotels).set({ status }).where(eq(hotels.id, hotelId));
    await recordAudit(db, {
      actorId: actor.userId,
      hotelId,
      action: status === "suspended" ? "hotel.suspended" : "hotel.reactivated",
      entityType: "hotel",
      entityId: hotelId,
      before: { status: hotel.status },
      after: { status, reason: parsed.data || undefined },
    });
  });
}

/** What the super user may see and change about a hotel's profile. The hotel's own owner changes the same fields on the Hotel details page. */
export interface HotelDetails {
  id: string; name: string; address: string | null; state: string | null; gstRegistered: boolean; gstin: string | null; website: string | null;
  contactEmail: string | null; currency: string; timeZone: string; checkInTime: string; checkOutTime: string; pricesIncludeGst: boolean;
}

const DETAIL_COLUMNS = {
  name: hotels.name, address: hotels.address, state: hotels.state, gstRegistered: hotels.gstRegistered, gstin: hotels.gstin, website: hotels.website,
  contactEmail: hotels.contactEmail, currency: hotels.currency, timeZone: hotels.timeZone, checkInTime: hotels.checkInTime, checkOutTime: hotels.checkOutTime,
  pricesIncludeGst: hotels.pricesIncludeGst,
};

/** The details of the given hotels, in one query. */
export async function listHotelDetails(actor: Actor, hotelIds: string[]): Promise<Map<string, HotelDetails>> {
  assertSuperUser(actor);
  if (!hotelIds.length) return new Map();
  const rows = await withDb({ userId: actor.userId }, (db) => db.select({ id: hotels.id, ...DETAIL_COLUMNS }).from(hotels).where(and(inArray(hotels.id, hotelIds), isNull(hotels.deletedAt))), { retry: true });
  return new Map(rows.map((r) => [r.id, r]));
}

/**
 * The app owner corrects a hotel's details: its name, address, GST registration, contact, time zone and times. The same
 * checks as for the hotel's own owner apply (a GST registered hotel needs a valid GSTIN). The change is in the audit log.
 */
export async function updateHotelDetails(actor: Actor, hotelId: string, input: unknown): Promise<void> {
  assertSuperUser(actor);
  const parsed = hotelProfileSchema.safeParse(input);
  if (!parsed.success) throw new AppError(parsed.error.issues[0]!.message);
  const next: HotelProfile = parsed.data;
  await withDb({ userId: actor.userId, hotelId }, async (db) => {
    const [before] = await db.select(DETAIL_COLUMNS).from(hotels).where(and(eq(hotels.id, hotelId), isNull(hotels.deletedAt))).limit(1);
    if (!before) throw new AppError("This hotel was not found.");
    const data = {
      ...next, address: next.address ?? null, state: next.state ?? null, gstin: next.gstRegistered ? next.gstin! : (next.gstin ?? null),
      website: next.website ?? null, contactEmail: next.contactEmail ?? null,
    };
    const { rowCount } = await db.update(hotels).set(data).where(eq(hotels.id, hotelId));
    if (rowCount !== 1) throw new AppError("This hotel was not found.");
    const changed = (Object.keys(DETAIL_COLUMNS) as (keyof typeof DETAIL_COLUMNS)[]).filter((key) => before[key] !== data[key]);
    if (!changed.length) return;
    await recordAudit(db, {
      actorId: actor.userId, hotelId, action: "hotel.updated", entityType: "hotel", entityId: hotelId,
      before: Object.fromEntries(changed.map((k) => [k, before[k]])),
      after: Object.fromEntries(changed.map((k) => [k, data[k]])),
    });
  });
}

/** Its users then see a message, and the database shows them nothing from the hotel. */
export const suspendHotel = (actor: Actor, hotelId: string, reason = "") =>
  setHotelStatus(actor, hotelId, "suspended", reason);

export const reactivateHotel = (actor: Actor, hotelId: string, reason = "") =>
  setHotelStatus(actor, hotelId, "active", reason);

/**
 * Opens a hotel for the super user, who then works in it as its owner. A reason is
 * required, and the start, the end and every change in between are in the audit log.
 */
export async function startSupport(actor: Actor, hotelId: string, reason: string): Promise<void> {
  assertSuperUser(actor);
  const parsed = reasonSchema(10).safeParse(reason);
  if (!parsed.success) throw new AppError(parsed.error.issues[0]!.message);
  if (actor.support) throw new AppError("End the support access you have open first.");
  await withDb({ userId: actor.userId, hotelId, support: true }, async (db) => {
    const hotel = await findLiveHotel(db, hotelId);
    if (hotel.status === "provisioning") throw new AppError("This hotel is not set up yet. Finish setting it up first.");
    await db.update(sessions).set({ hotelId, supportReason: parsed.data, supportStartedAt: new Date() }).where(eq(sessions.id, actor.sessionId));
    await recordAudit(db, {
      actorId: actor.userId,
      hotelId,
      action: "support.started",
      entityType: "hotel",
      entityId: hotelId,
      after: { reason: parsed.data, hotelStatus: hotel.status },
    });
  });
}

export async function endSupport(actor: Actor): Promise<void> {
  assertSuperUser(actor);
  const hotel = actor.hotel;
  if (!actor.support || !hotel) throw new AppError("No hotel is open for support.");
  await withDb(scopeOf(actor), async (db) => {
    await recordSupportEnd(db, actor.userId, hotel.id, "ended by the super user");
    await db.update(sessions).set({ hotelId: null, supportReason: null, supportStartedAt: null }).where(eq(sessions.id, actor.sessionId));
  });
}
