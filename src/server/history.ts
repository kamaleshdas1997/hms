import { and, asc, desc, eq, gte, lt, or } from "drizzle-orm";
import { assertReady, scopeOf, type Actor } from "./auth";
import { withDb } from "./db";
import { AppError, ForbiddenError } from "./errors";
import { auditLog, hotelMembers, plans, subscriptions, users } from "./schema";
import type { AuditView } from "@/shared/audit-text";

export const HISTORY_PAGE = 50;

export interface HistoryQuery {
  userId?: string;
  action?: string;
  /** Days in the hotel's time zone, both included. */
  from?: string;
  to?: string;
  /** Show entries older than this one (the id of the last entry of the page before). */
  before?: string;
}

/**
 * The recorded history of the hotel the person has open, for its owner (the report permission) on a plan that includes
 * it. The database only lets a person read their own hotel's entries; a super user sees theirs too, marked as support.
 */
export async function listHistory(actor: Actor, q: HistoryQuery = {}): Promise<{ entries: AuditView[]; next: string | null; people: { id: string; name: string }[]; actions: string[] }> {
  assertReady(actor);
  const hotel = actor.hotel;
  if (!hotel) throw new AppError("Choose a hotel first.");
  if (!actor.permissions.has("report.view")) throw new ForbiddenError();
  const day = /^\d{4}-\d{2}-\d{2}$/;
  if ((q.from && !day.test(q.from)) || (q.to && !day.test(q.to))) throw new AppError("Choose real dates.");
  return withDb(scopeOf(actor), async (db) => {
    const [sub] = await db.select({ features: plans.features, name: plans.name }).from(subscriptions).innerJoin(plans, eq(plans.code, subscriptions.planCode)).where(eq(subscriptions.hotelId, hotel.id)).limit(1);
    if (!actor.isSuperUser && !sub?.features.includes("audit_history")) {
      throw new AppError(`The history of changes is not part of the ${sub?.name ?? "current"} plan. Move to the Pro plan or a bigger one to see it.`);
    }
    const [cursor] = q.before ? await db.select({ createdAt: auditLog.createdAt, id: auditLog.id, hotelId: auditLog.hotelId }).from(auditLog).where(eq(auditLog.id, q.before)).limit(1) : [];
    // The hotel's own day, so that "the 5th" means the 5th where the hotel is.
    const start = q.from ? new Date(`${q.from}T00:00:00+05:30`) : undefined;
    const end = q.to ? new Date(new Date(`${q.to}T00:00:00+05:30`).getTime() + 86_400_000) : undefined;
    const found = await db
      .select({ entry: auditLog, actorName: users.name })
      .from(auditLog).leftJoin(users, eq(users.id, auditLog.actorUserId))
      .where(and(
        eq(auditLog.hotelId, hotel.id),
        q.userId ? eq(auditLog.actorUserId, q.userId) : undefined,
        q.action ? eq(auditLog.action, q.action) : undefined,
        start ? gte(auditLog.createdAt, start) : undefined,
        end ? lt(auditLog.createdAt, end) : undefined,
        cursor && cursor.hotelId === hotel.id ? or(lt(auditLog.createdAt, cursor.createdAt), and(eq(auditLog.createdAt, cursor.createdAt), lt(auditLog.id, cursor.id))) : undefined,
      ))
      .orderBy(desc(auditLog.createdAt), desc(auditLog.id))
      .limit(HISTORY_PAGE + 1);
    const rows = found.map((f) => ({ ...f.entry, actor: f.actorName === null ? null : { name: f.actorName } }));
    const page = rows.slice(0, HISTORY_PAGE);
    const people = await db.select({ id: users.id, name: users.name }).from(hotelMembers).innerJoin(users, eq(users.id, hotelMembers.userId)).where(eq(hotelMembers.hotelId, hotel.id));
    const actions = (await db.selectDistinct({ action: auditLog.action }).from(auditLog).where(eq(auditLog.hotelId, hotel.id)).orderBy(asc(auditLog.action))).map((a) => a.action);
    return {
      entries: page.map((r) => ({
        id: r.id, at: r.createdAt.toISOString(), action: r.action, entityType: r.entityType, entityId: r.entityId,
        actorName: r.actor?.name ?? "", actorId: r.actorUserId,
        before: (r.before as Record<string, unknown> | null) ?? null, after: (r.after as Record<string, unknown> | null) ?? null, support: r.support,
      })),
      next: rows.length > HISTORY_PAGE ? page[page.length - 1]!.id : null,
      people: people.map((p) => ({ id: p.id, name: p.name })),
      actions,
    };
  });
}
