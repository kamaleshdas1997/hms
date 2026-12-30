import { randomUUID } from "node:crypto";
import type { Prisma } from "@/generated/prisma/client";
import { recordAudit } from "./audit";
import { assertReady, assertSuperUser, scopeOf, type Actor } from "./auth";
import { cached, clearCache } from "./cache";
import { withDb, type Db } from "./db";
import { AppError, ForbiddenError } from "./errors";
import { addDays } from "@/shared/bookings";
import {
  CUSTOM_TERMS_PLAN, createInvoiceSchema, payInvoiceSchema, setHotelPlanSchema, termsOf, updatePlanSchema,
  type Overrides, type PlanRecord, type Terms,
} from "@/shared/plans";

const dateOf = (day: string) => new Date(`${day}T00:00:00Z`);
const dayOf = (value: Date) => value.toISOString().slice(0, 10);
const problem = (error: { issues: { message: string }[] }) => new AppError(error.issues[0]?.message ?? "Check the details and try again.");

type PlanRow = Prisma.PlanGetPayload<object>;
const toPlan = (p: PlanRow): PlanRecord => ({
  code: p.code, name: p.name, pricePaise: p.pricePaise, trialDays: p.trialDays, roomLimit: p.roomLimit, staffLimit: p.staffLimit,
  reportMonths: p.reportMonths, features: p.features, graceDays: p.graceDays,
});

/** The plans' own terms are the same for every hotel and change only when the super user edits them, so they are cached (see cache.ts). */
export async function listPlans(actor: Actor): Promise<PlanRecord[]> {
  assertReady(actor);
  return cached("plans", async () => (await withDb({}, (db) => db.plan.findMany({ orderBy: { sortOrder: "asc" } }), { retry: true })).map(toPlan));
}

/**
 * Prices, limits and features are data the super user edits here, not code. A price change is for the future: the
 * invoices already made keep the amount they were made with, and a hotel's history keeps the terms it was changed to.
 */
export async function updatePlan(actor: Actor, input: unknown): Promise<PlanRecord> {
  assertSuperUser(actor);
  const parsed = updatePlanSchema.safeParse(input);
  if (!parsed.success) throw problem(parsed.error);
  const p = parsed.data;
  return withDb({ userId: actor.userId }, async (db) => {
    const before = await db.plan.findUnique({ where: { code: p.code } });
    if (!before) throw new AppError("That plan was not found.");
    const { count } = await db.plan.updateMany({
      where: { code: p.code },
      data: { name: p.name, pricePaise: p.pricePaise, trialDays: p.trialDays, roomLimit: p.roomLimit, staffLimit: p.staffLimit, reportMonths: p.reportMonths, features: p.features, graceDays: p.graceDays },
    });
    if (count !== 1) throw new ForbiddenError();
    const after = (await db.plan.findUnique({ where: { code: p.code } }))!;
    await recordAudit(db, { actorId: actor.userId, action: "plan.changed", entityType: "plan", entityId: p.code, before: toPlan(before) as never, after: toPlan(after) as never });
    return toPlan(after);
  }).finally(clearCache);
}

export interface SubscriptionView {
  hotelId: string; terms: Terms; startedOn: string; endsOn: string | null; trialEndsOn: string | null;
  overrides: Overrides;
}
export interface SubscriptionChangeView { id: string; planCode: string; startsOn: string; endsOn: string | null; terms: Terms; note: string; changedAt: string }

type SubscriptionRow = Prisma.SubscriptionGetPayload<{ include: { plan: true } }>;

export async function readSubscription(db: Db, hotelId: string): Promise<SubscriptionView | null> {
  const s = await db.subscription.findUnique({ where: { hotelId }, include: { plan: true } });
  return s ? toSubscription(s) : null;
}

function toSubscription(s: SubscriptionRow): SubscriptionView {
  const hotelId = s.hotelId;
  const overrides: Overrides = { pricePaise: s.priceOverridePaise, roomLimit: s.roomLimitOverride, staffLimit: s.staffLimitOverride, reportMonths: s.reportMonthsOverride };
  return {
    hotelId, terms: termsOf(toPlan(s.plan), overrides), overrides, startedOn: dayOf(s.startedAt),
    // The end date is the day the plan stops (inclusive); it is stored as the start of the next day.
    endsOn: s.endsAt ? dayOf(new Date(s.endsAt.getTime() - 1)) : null,
    trialEndsOn: s.trialEndsAt ? dayOf(s.trialEndsAt) : null,
  };
}

/** The plans and the plan histories of many hotels, for the super user's page: two queries however many hotels there are. */
export async function listPlanOverview(actor: Actor, hotelIds: string[]): Promise<Map<string, { subscription: SubscriptionView | null; history: SubscriptionChangeView[] }>> {
  assertSuperUser(actor);
  // One after the other: a transaction has one connection, which can run one query at a time.
  const [subs, changes] = await withDb({ userId: actor.userId }, async (db) => [
    await db.subscription.findMany({ where: { hotelId: { in: hotelIds } }, include: { plan: true } }),
    await db.subscriptionChange.findMany({ where: { hotelId: { in: hotelIds } }, orderBy: [{ changedAt: "desc" }, { id: "asc" }] }),
  ] as const, { retry: true });
  const overview = new Map(hotelIds.map((id) => [id, { subscription: null as SubscriptionView | null, history: [] as SubscriptionChangeView[] }]));
  for (const sub of subs) overview.get(sub.hotelId)!.subscription = toSubscription(sub);
  for (const r of changes) overview.get(r.hotelId)!.history.push(toChange(r));
  return overview;
}

const toChange = (r: Prisma.SubscriptionChangeGetPayload<object>): SubscriptionChangeView => ({
  id: r.id, planCode: r.planCode, startsOn: dayOf(r.startsOn), endsOn: r.endsOn ? dayOf(r.endsOn) : null,
  terms: r.terms as unknown as Terms, note: r.note, changedAt: r.changedAt.toISOString(),
});

/** The plan of a hotel. The super user can read any hotel's; an owner can read their own hotel's. */
export async function getSubscription(actor: Actor, hotelId: string): Promise<SubscriptionView | null> {
  assertReady(actor);
  if (!actor.isSuperUser && actor.hotel?.id !== hotelId) throw new ForbiddenError();
  return withDb(actor.isSuperUser ? { userId: actor.userId } : scopeOf(actor), (db) => readSubscription(db, hotelId));
}

export async function listPlanChanges(actor: Actor, hotelId: string): Promise<SubscriptionChangeView[]> {
  assertReady(actor);
  if (!actor.isSuperUser && !(actor.hotel?.id === hotelId && actor.permissions.has("report.view"))) throw new ForbiddenError();
  const rows = await withDb(actor.isSuperUser ? { userId: actor.userId } : scopeOf(actor), (db) =>
    db.subscriptionChange.findMany({ where: { hotelId }, orderBy: [{ changedAt: "desc" }, { id: "asc" }] }),
  );
  return rows.map(toChange);
}

/**
 * Moves a hotel to a plan from a date, with an end date if the plan has one. Every change is kept in the hotel's
 * history with the terms as they were then. Only an Enterprise hotel can have its own price and limits.
 */
export async function setHotelPlan(actor: Actor, input: unknown): Promise<SubscriptionView> {
  assertSuperUser(actor);
  const parsed = setHotelPlanSchema.safeParse(input);
  if (!parsed.success) throw problem(parsed.error);
  const r = parsed.data;
  if (r.endsOn !== null && r.endsOn < r.startsOn) throw new AppError("The end date cannot be before the start date.");
  const custom = Object.values(r.overrides).some((v) => v !== null);
  if (custom && r.planCode !== CUSTOM_TERMS_PLAN) throw new AppError("Only an Enterprise hotel can have its own price and limits.");
  return withDb({ userId: actor.userId, hotelId: r.hotelId }, async (db) => {
    const plan = await db.plan.findUnique({ where: { code: r.planCode } });
    if (!plan) throw new AppError("Choose a plan from the list.");
    const before = await readSubscription(db, r.hotelId);
    if (!before) throw new AppError("That hotel has no plan to change.");
    const terms = termsOf(toPlan(plan), r.overrides);
    const startsAt = dateOf(r.startsOn);
    const { count } = await db.subscription.updateMany({
      where: { hotelId: r.hotelId },
      data: {
        planCode: r.planCode, startedAt: startsAt,
        trialEndsAt: plan.trialDays ? new Date(startsAt.getTime() + plan.trialDays * 86_400_000) : null,
        // The plan runs to the end of its last day.
        endsAt: r.endsOn ? dateOf(addDays(r.endsOn, 1)) : null,
        priceOverridePaise: r.overrides.pricePaise, roomLimitOverride: r.overrides.roomLimit,
        staffLimitOverride: r.overrides.staffLimit, reportMonthsOverride: r.overrides.reportMonths,
      },
    });
    if (count !== 1) throw new ForbiddenError();
    const id = randomUUID();
    await db.subscriptionChange.createMany({
      data: { id, hotelId: r.hotelId, planCode: r.planCode, startsOn: startsAt, endsOn: r.endsOn ? dateOf(r.endsOn) : null, terms: terms as never, note: r.note.trim(), changedBy: actor.userId },
    });
    await recordAudit(db, {
      actorId: actor.userId, hotelId: r.hotelId, action: "subscription.changed", entityType: "subscription", entityId: r.hotelId,
      before: { plan: before.terms.planCode, startedOn: before.startedOn, endsOn: before.endsOn, custom: before.terms.custom },
      after: { plan: r.planCode, startsOn: r.startsOn, endsOn: r.endsOn, custom, note: r.note.trim() },
    });
    return (await readSubscription(db, r.hotelId))!;
  });
}

// ---------------------------------------------------------------------------------------------------- invoices

export interface InvoiceView {
  id: string; hotelId: string; hotelName: string; planCode: string; periodStart: string; periodEnd: string; amountPaise: number;
  status: string; paidOn: string | null; paidNote: string; gateway: string | null; gatewayRef: string | null; createdAt: string;
}
type InvoiceRow = Prisma.InvoiceGetPayload<{ include: { hotel: { select: { name: true } } } }>;
const toInvoice = (i: InvoiceRow): InvoiceView => ({
  id: i.id, hotelId: i.hotelId, hotelName: i.hotel.name, planCode: i.planCode, periodStart: dayOf(i.periodStart), periodEnd: dayOf(i.periodEnd),
  amountPaise: i.amountPaise, status: i.status, paidOn: i.paidOn ? dayOf(i.paidOn) : null, paidNote: i.paidNote, gateway: i.gateway, gatewayRef: i.gatewayRef,
  createdAt: i.createdAt.toISOString(),
});

/** The super user sees every hotel's invoices; an owner sees their own hotel's. */
export async function listInvoices(actor: Actor, hotelId?: string): Promise<InvoiceView[]> {
  assertReady(actor);
  if (!actor.isSuperUser && !(actor.hotel && actor.permissions.has("report.view"))) throw new ForbiddenError();
  const rows = await withDb(actor.isSuperUser ? { userId: actor.userId } : scopeOf(actor), (db) =>
    db.invoice.findMany({
      where: { hotelId: actor.isSuperUser ? hotelId : actor.hotel!.id },
      include: { hotel: { select: { name: true } } }, orderBy: [{ periodStart: "desc" }, { createdAt: "desc" }],
    }),
  );
  return rows.map(toInvoice);
}

/** Makes an invoice. The amount is written into it now (the hotel's monthly price unless one is given) and never follows the plan's price afterwards. */
export async function createInvoice(actor: Actor, input: unknown): Promise<InvoiceView> {
  assertSuperUser(actor);
  const parsed = createInvoiceSchema.safeParse(input);
  if (!parsed.success) throw problem(parsed.error);
  const r = parsed.data;
  if (r.periodEnd < r.periodStart) throw new AppError("The end of the period cannot be before its start.");
  return withDb({ userId: actor.userId, hotelId: r.hotelId }, async (db) => {
    const load = (id: string) => db.invoice.findUnique({ where: { id }, include: { hotel: { select: { name: true } } } });
    const existing = await load(r.id);
    if (existing) return toInvoice(existing);
    const sub = await readSubscription(db, r.hotelId);
    if (!sub) throw new AppError("That hotel has no plan.");
    const amount = r.amountPaise ?? sub.terms.pricePaise;
    if (amount === null) throw new AppError("This plan has no set price. Enter the amount for the invoice.");
    if ((await db.invoice.createMany({ data: { id: r.id, hotelId: r.hotelId, planCode: sub.terms.planCode, periodStart: dateOf(r.periodStart), periodEnd: dateOf(r.periodEnd), amountPaise: amount, createdBy: actor.userId } })).count !== 1) throw new ForbiddenError();
    await recordAudit(db, { actorId: actor.userId, hotelId: r.hotelId, action: "invoice.created", entityType: "invoice", entityId: r.id, after: { plan: sub.terms.planCode, periodStart: r.periodStart, periodEnd: r.periodEnd, amountPaise: amount } });
    return toInvoice((await load(r.id))!);
  });
}

async function changeInvoice(actor: Actor, id: string, to: "paid" | "void", extra: { paidOn?: string; note?: string }): Promise<InvoiceView> {
  const found = await withDb({ userId: actor.userId }, (db) => db.invoice.findUnique({ where: { id }, select: { hotelId: true } }), { retry: true });
  if (!found) throw new AppError("That invoice was not found.");
  return withDb({ userId: actor.userId, hotelId: found.hotelId }, async (db) => {
    const load = () => db.invoice.findUnique({ where: { id }, include: { hotel: { select: { name: true } } } });
    const before = await load();
    if (!before) throw new AppError("That invoice was not found.");
    if (before.status === to) return toInvoice(before);
    if (before.status !== "due") throw new AppError(before.status === "paid" ? "A paid invoice cannot be changed." : "A cancelled invoice cannot be changed.");
    const { count } = await db.invoice.updateMany({
      where: { id, status: "due" },
      data: { status: to, paidOn: to === "paid" ? dateOf(extra.paidOn!) : null, paidNote: extra.note ?? "", updatedAt: new Date() },
    });
    if (count !== 1) throw new ForbiddenError();
    await recordAudit(db, { actorId: actor.userId, hotelId: before.hotelId, action: to === "paid" ? "invoice.paid" : "invoice.voided", entityType: "invoice", entityId: id, before: { status: before.status }, after: { status: to, paidOn: extra.paidOn ?? null, note: extra.note ?? "" } });
    return toInvoice((await load())!);
  });
}

/** Marks an invoice paid by hand, with the date and how (a bank reference or cheque number). */
export async function markInvoicePaid(actor: Actor, input: unknown): Promise<InvoiceView> {
  assertSuperUser(actor);
  const parsed = payInvoiceSchema.safeParse(input);
  if (!parsed.success) throw problem(parsed.error);
  return changeInvoice(actor, parsed.data.id, "paid", { paidOn: parsed.data.paidOn, note: parsed.data.note.trim() });
}

/** An invoice made by mistake is cancelled, not deleted. */
export async function voidInvoice(actor: Actor, id: string): Promise<InvoiceView> {
  assertSuperUser(actor);
  return changeInvoice(actor, id, "void", {});
}
