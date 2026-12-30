import { peopleWithMfa } from "./mfa";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { HotelStatus } from "@/generated/prisma/enums";
import { termsOf } from "@/shared/plans";
import { onboardHotelSchema, type OnboardHotel } from "@/shared/validation";
import { insertPerson, withNewAccount } from "./accounts";
import { recordAudit } from "./audit";
import { assertSuperUser, recordSupportEnd, scopeOf, type Actor } from "./auth";
import { withDb, type Db } from "./db";
import { AppError } from "./errors";
import { hotelProfileSchema, type HotelProfile } from "@/shared/hotel-profile";

export interface HotelSummary {
  id: string;
  name: string;
  status: HotelStatus;
  timeZone: string;
  createdAt: Date;
  plan: string;
  owners: string;
  ownerList: { id: string; name: string; hasTwoStep: boolean }[];
}

export async function listHotels(actor: Actor): Promise<HotelSummary[]> {
  assertSuperUser(actor);
  const hotels = await withDb({ userId: actor.userId }, (db) =>
    db.hotel.findMany({
      where: { deletedAt: null },
      include: {
        subscription: { include: { plan: true } },
        members: {
          where: { role: "owner", removedAt: null },
          include: { user: true },
          orderBy: { user: { name: "asc" } },
        },
      },
      orderBy: [{ createdAt: "desc" }, { id: "asc" }],
    }),
  );
  const twoStep = await peopleWithMfa(hotels.flatMap((x) => x.members.map((m) => m.userId)));
  return hotels.map(({ id, name, status, timeZone, createdAt, subscription, members }) => ({
    id,
    name,
    status,
    timeZone,
    createdAt,
    plan: subscription?.plan.name ?? "No",
    owners: members.map(({ user }) => `${user.name} (${user.email})`).join(", "),
    ownerList: members.map(({ user }) => ({ id: user.id, name: user.name, hasTwoStep: twoStep.has(user.id) })),
  }));
}

export interface OnboardingChoices {
  plans: { code: string; name: string; pricePaise: number | null; trialDays: number | null }[];
  owners: { id: string; name: string; email: string }[];
}

const OWNS_A_HOTEL = { memberships: { some: { role: "owner", removedAt: null } } } as const;

export async function getOnboardingChoices(actor: Actor): Promise<OnboardingChoices> {
  assertSuperUser(actor);
  return withDb({ userId: actor.userId }, async (db) => ({
    plans: await db.plan.findMany({
      select: { code: true, name: true, pricePaise: true, trialDays: true },
      orderBy: { sortOrder: "asc" },
    }),
    owners: await db.user.findMany({
      where: OWNS_A_HOTEL,
      select: { id: true, name: true, email: true },
      orderBy: [{ name: "asc" }, { id: "asc" }],
    }),
  }));
}

export interface OnboardedHotel {
  hotelId: string;
  hotelName: string;
  ownerEmail: string;
  /** Shown once. Null when an existing owner was chosen. */
  temporaryPassword: string | null;
}

/** Creates the hotel, owner, plan and default permissions together, or nothing at all. */
export async function onboardHotel(actor: Actor, input: OnboardHotel): Promise<OnboardedHotel> {
  assertSuperUser(actor);
  const parsed = onboardHotelSchema.safeParse(input);
  if (!parsed.success) throw new AppError(parsed.error.issues[0]!.message);
  const { hotelName, planCode, owner } = parsed.data;
  const hotelId = randomUUID();

  const save = (ownerId: string, temporaryPassword: string | null) =>
    withDb({ userId: actor.userId, hotelId }, async (db) => {
      const plan = await db.plan.findUnique({ where: { code: planCode } });
      if (!plan) throw new AppError("Choose a plan from the list.");

      let ownerEmail: string;
      if (owner.kind === "new") {
        await insertPerson(db, ownerId, owner);
        ownerEmail = owner.email;
      } else {
        const found = await db.user.findFirst({ where: { id: ownerId, ...OWNS_A_HOTEL } });
        if (!found) throw new AppError("Choose an owner from the list.");
        ownerEmail = found.email;
      }

      await db.hotel.createMany({ data: { id: hotelId, name: hotelName } });
      await db.subscription.createMany({
        data: {
          hotelId,
          planCode,
          trialEndsAt: plan.trialDays ? new Date(Date.now() + plan.trialDays * 86_400_000) : null,
        },
      });
      // The plan's history starts here, with the terms as they are today.
      await db.subscriptionChange.createMany({
        data: {
          id: randomUUID(), hotelId, planCode, startsOn: new Date(`${new Date().toISOString().slice(0, 10)}T00:00:00Z`),
          terms: termsOf({ code: plan.code, name: plan.name, pricePaise: plan.pricePaise, trialDays: plan.trialDays, roomLimit: plan.roomLimit, staffLimit: plan.staffLimit, reportMonths: plan.reportMonths, features: plan.features, graceDays: plan.graceDays }) as never,
          note: "Hotel onboarded", changedBy: actor.userId,
        },
      });
      await db.hotelMember.createMany({ data: { hotelId, userId: ownerId, role: "owner" } });
      const defaults = await db.defaultRolePermission.findMany();
      await db.rolePermission.createMany({ data: defaults.map((d) => ({ hotelId, ...d })) });
      await recordAudit(db, {
        actorId: actor.userId,
        hotelId,
        action: "hotel.onboarded",
        entityType: "hotel",
        entityId: hotelId,
        after: { name: hotelName, plan: planCode, ownerId, newOwner: owner.kind === "new" },
      });
      return { hotelId, hotelName, ownerEmail, temporaryPassword };
    });

  if (owner.kind === "existing") return save(owner.userId, null);
  return withNewAccount(
    owner.email,
    "This email already has an account. If they own another hotel, pick them as an existing owner.",
    ({ userId, temporaryPassword }) => save(userId, temporaryPassword),
  );
}

// -------------------------------------------------- suspending and support access

const reasonSchema = (min: number) =>
  z
    .string()
    .trim()
    .min(min, min ? `Give a reason of at least ${min} characters.` : "")
    .max(500, "Keep the reason under 500 characters.");

async function findLiveHotel(db: Db, hotelId: string) {
  const hotel = await db.hotel.findFirst({ where: { id: hotelId, deletedAt: null } });
  if (!hotel) throw new AppError("This hotel was not found.");
  return hotel;
}

async function setHotelStatus(
  actor: Actor,
  hotelId: string,
  status: HotelStatus,
  reason: string,
): Promise<void> {
  assertSuperUser(actor);
  const parsed = reasonSchema(0).safeParse(reason);
  if (!parsed.success) throw new AppError(parsed.error.issues[0]!.message);
  await withDb({ userId: actor.userId, hotelId }, async (db) => {
    const hotel = await findLiveHotel(db, hotelId);
    if (hotel.status === status) {
      throw new AppError(status === "suspended" ? "This hotel is already suspended." : "This hotel is not suspended.");
    }
    await db.hotel.updateMany({ where: { id: hotelId }, data: { status } });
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
  name: true, address: true, state: true, gstRegistered: true, gstin: true, website: true, contactEmail: true, currency: true,
  timeZone: true, checkInTime: true, checkOutTime: true, pricesIncludeGst: true,
} as const;

/** The details of the given hotels, in one query. */
export async function listHotelDetails(actor: Actor, hotelIds: string[]): Promise<Map<string, HotelDetails>> {
  assertSuperUser(actor);
  if (!hotelIds.length) return new Map();
  const rows = await withDb({ userId: actor.userId }, (db) => db.hotel.findMany({ where: { id: { in: hotelIds }, deletedAt: null }, select: { id: true, ...DETAIL_COLUMNS } }), { retry: true });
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
    const before = await db.hotel.findFirst({ where: { id: hotelId, deletedAt: null }, select: DETAIL_COLUMNS });
    if (!before) throw new AppError("This hotel was not found.");
    const data = {
      ...next, address: next.address ?? null, state: next.state ?? null, gstin: next.gstRegistered ? next.gstin! : (next.gstin ?? null),
      website: next.website ?? null, contactEmail: next.contactEmail ?? null,
    };
    const { count } = await db.hotel.updateMany({ where: { id: hotelId }, data });
    if (count !== 1) throw new AppError("This hotel was not found.");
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
    await db.session.updateMany({
      where: { id: actor.sessionId },
      data: { hotelId, supportReason: parsed.data, supportStartedAt: new Date() },
    });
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
    await db.session.updateMany({
      where: { id: actor.sessionId },
      data: { hotelId: null, supportReason: null, supportStartedAt: null },
    });
  });
}
