import { eq } from "drizzle-orm";
import type { Actor } from "./auth";
import { withDb, type Db } from "./db";
import { plans, subscriptions } from "./schema";
import { planAccess, type PlanAccess } from "@/shared/access";
import { dayOf } from "@/shared/offline";

const dayBefore = (instant: Date) => new Date(instant.getTime() - 1).toISOString().slice(0, 10);

/** The plan state of the hotel the person has open, or null for a hotel with no plan. A trial or plan with an end date runs to the end of its last day. */
export async function loadPlanAccess(actor: Pick<Actor, "userId" | "hotel" | "support">, now = new Date()): Promise<PlanAccess | null> {
  const hotel = actor.hotel;
  if (!hotel) return null;
  return withDb({ userId: actor.userId, hotelId: hotel.id, support: actor.support !== null }, (db) => planAccessIn(db, hotel, now), { retry: true });
}

/** The same, inside a transaction that already acts for the person and the hotel, so that it costs no extra round trips. */
export async function planAccessIn(db: Db, hotel: { id: string; timeZone: string }, now = new Date()): Promise<PlanAccess | null> {
  const [sub] = await db
    .select({ endsAt: subscriptions.endsAt, trialEndsAt: subscriptions.trialEndsAt, graceDays: plans.graceDays })
    .from(subscriptions).innerJoin(plans, eq(plans.code, subscriptions.planCode))
    .where(eq(subscriptions.hotelId, hotel.id)).limit(1);
  if (!sub) return null;
  const end = sub.endsAt ?? sub.trialEndsAt;
  return planAccess({ endsOn: end ? dayBefore(end) : null, graceDays: sub.graceDays }, dayOf(now, hotel.timeZone));
}
