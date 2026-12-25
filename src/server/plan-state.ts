import type { Actor } from "./auth";
import { withDb } from "./db";
import { planAccess, type PlanAccess } from "@/shared/access";
import { dayOf } from "@/shared/offline";

const dayBefore = (instant: Date) => new Date(instant.getTime() - 1).toISOString().slice(0, 10);

/** The plan state of the hotel the person has open, or null for a hotel with no plan. A trial or plan with an end date runs to the end of its last day. */
export async function loadPlanAccess(actor: Pick<Actor, "userId" | "hotel" | "support">, now = new Date()): Promise<PlanAccess | null> {
  const hotel = actor.hotel;
  if (!hotel) return null;
  const sub = await withDb({ userId: actor.userId, hotelId: hotel.id, support: actor.support !== null }, (db) =>
    db.subscription.findUnique({ where: { hotelId: hotel.id }, include: { plan: { select: { graceDays: true } } } }),
  );
  if (!sub) return null;
  const end = sub.endsAt ?? sub.trialEndsAt;
  return planAccess({ endsOn: end ? dayBefore(end) : null, graceDays: sub.plan.graceDays }, dayOf(now, hotel.timeZone));
}
