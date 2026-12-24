import { randomUUID } from "node:crypto";
import type { HotelStatus } from "@/generated/prisma/enums";
import { onboardHotelSchema, type OnboardHotel } from "@/shared/validation";
import { insertPerson, withNewAccount } from "./accounts";
import { recordAudit } from "./audit";
import { assertSuperUser, type Actor } from "./auth";
import { withDb } from "./db";
import { AppError } from "./errors";

export interface HotelSummary {
  id: string;
  name: string;
  status: HotelStatus;
  timeZone: string;
  createdAt: Date;
  plan: string;
  owners: string;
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
  return hotels.map(({ id, name, status, timeZone, createdAt, subscription, members }) => ({
    id,
    name,
    status,
    timeZone,
    createdAt,
    plan: subscription?.plan.name ?? "No",
    owners: members.map(({ user }) => `${user.name} (${user.email})`).join(", "),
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
