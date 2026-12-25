import { assertReady, scopeOf, type Actor } from "./auth";
import { withDb } from "./db";
import { AppError, ForbiddenError } from "./errors";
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
    const sub = await db.subscription.findUnique({ where: { hotelId: hotel.id }, include: { plan: { select: { features: true, name: true } } } });
    if (!actor.isSuperUser && !sub?.plan.features.includes("audit_history")) {
      throw new AppError(`The history of changes is not part of the ${sub?.plan.name ?? "current"} plan. Move to the Pro plan or a bigger one to see it.`);
    }
    const cursor = q.before ? await db.auditEntry.findUnique({ where: { id: q.before }, select: { createdAt: true, id: true, hotelId: true } }) : null;
    // The hotel's own day, so that "the 5th" means the 5th where the hotel is.
    const start = q.from ? new Date(`${q.from}T00:00:00+05:30`) : undefined;
    const end = q.to ? new Date(new Date(`${q.to}T00:00:00+05:30`).getTime() + 86_400_000) : undefined;
    const rows = await db.auditEntry.findMany({
      where: {
        hotelId: hotel.id,
        ...(q.userId ? { actorUserId: q.userId } : {}),
        ...(q.action ? { action: q.action } : {}),
        ...(start || end ? { createdAt: { ...(start ? { gte: start } : {}), ...(end ? { lt: end } : {}) } } : {}),
        ...(cursor && cursor.hotelId === hotel.id ? { OR: [{ createdAt: { lt: cursor.createdAt } }, { createdAt: cursor.createdAt, id: { lt: cursor.id } }] } : {}),
      },
      include: { actor: { select: { name: true } } },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: HISTORY_PAGE + 1,
    });
    const page = rows.slice(0, HISTORY_PAGE);
    const people = await db.hotelMember.findMany({ where: { hotelId: hotel.id }, include: { user: { select: { id: true, name: true } } } });
    const actions = (await db.auditEntry.findMany({ where: { hotelId: hotel.id }, distinct: ["action"], select: { action: true }, orderBy: { action: "asc" } })).map((a) => a.action);
    return {
      entries: page.map((r) => ({
        id: r.id, at: r.createdAt.toISOString(), action: r.action, entityType: r.entityType, entityId: r.entityId,
        actorName: r.actor?.name ?? "", actorId: r.actorUserId,
        before: (r.before as Record<string, unknown> | null) ?? null, after: (r.after as Record<string, unknown> | null) ?? null, support: r.support,
      })),
      next: rows.length > HISTORY_PAGE ? page[page.length - 1]!.id : null,
      people: people.map((p) => ({ id: p.user.id, name: p.user.name })),
      actions,
    };
  });
}
