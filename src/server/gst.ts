import { randomUUID } from "node:crypto";
import { recordAudit } from "./audit";
import { assertSuperUser, type Actor } from "./auth";
import { cached, clearCache } from "./cache";
import { withDb, type Db } from "./db";
import { AppError } from "./errors";
import { dayOf } from "@/shared/offline";
import type { GstBracket, SuggestionRule } from "@/shared/money";

const day = (date: Date) => date.toISOString().slice(0, 10);

async function readBrackets(db: Db): Promise<GstBracket[]> {
  const rows = await db.gstBracket.findMany({ include: { rates: true }, orderBy: { createdAt: "asc" } });
  return rows.map((b) => ({
    id: b.id, name: b.name, retired: b.retiredAt !== null,
    rates: b.rates.map((r) => ({ rateBp: r.rateBp, effectiveFrom: day(r.effectiveFrom) })).sort((a, c) => a.effectiveFrom.localeCompare(c.effectiveFrom)),
  }));
}

async function readRule(db: Db): Promise<SuggestionRule> {
  const rule = await db.gstRule.findFirst();
  if (!rule) throw new AppError("The GST suggestion rule is missing.");
  return { thresholdPaise: Number(rule.thresholdPaise), belowBracketId: rule.belowBracketId, aboveBracketId: rule.aboveBracketId };
}

/**
 * Everyone who is logged in can read the brackets: bills and devices need them. They are the same for every hotel and change
 * only when the super user edits them, and every device download and booking page needs them, so they are cached (see cache.ts).
 * The edits below read the database itself and clear the cache once saved.
 */
export async function listBrackets(actor: Actor): Promise<{ brackets: GstBracket[]; rule: SuggestionRule }> {
  void actor;
  return cached("gst", () => withDb({}, async (db) => ({ brackets: await readBrackets(db), rule: await readRule(db) })));
}

const percent = (rateBp: number) => {
  if (!Number.isInteger(rateBp) || rateBp < 0 || rateBp > 10_000) throw new AppError("A GST rate is between 0% and 100%.");
};
const date = (value: string, now: Date) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || Number.isNaN(Date.parse(value))) throw new AppError("Enter the start date.");
  if (value < dayOf(now, "Asia/Kolkata")) throw new AppError("A new rate cannot start in the past: it would change bills already issued.");
};

export async function addBracket(actor: Actor, input: { name: string; rateBp: number; effectiveFrom: string }, now = new Date()): Promise<void> {
  assertSuperUser(actor);
  const name = input.name.trim();
  if (!name || name.length > 40) throw new AppError("Enter a name for the bracket, like 12%.");
  percent(input.rateBp);
  date(input.effectiveFrom, now);
  await withDb({ userId: actor.userId }, async (db) => {
    if (await db.gstBracket.findUnique({ where: { name } })) throw new AppError("There is already a bracket with that name.");
    const id = randomUUID();
    await db.gstBracket.createMany({ data: { id, name } });
    await db.gstRate.createMany({ data: { id: randomUUID(), bracketId: id, rateBp: input.rateBp, effectiveFrom: new Date(input.effectiveFrom) } });
    await recordAudit(db, { actorId: actor.userId, action: "gst.bracket_added", entityType: "gst_bracket", entityId: id, after: { name, rateBp: input.rateBp, effectiveFrom: input.effectiveFrom } });
  }).finally(clearCache);
}

/** A rate change is a new rate with a start date. Earlier rates stay, so past bills keep theirs. */
export async function addRate(actor: Actor, input: { bracketId: string; rateBp: number; effectiveFrom: string }, now = new Date()): Promise<void> {
  assertSuperUser(actor);
  percent(input.rateBp);
  date(input.effectiveFrom, now);
  await withDb({ userId: actor.userId }, async (db) => {
    const bracket = await db.gstBracket.findUnique({ where: { id: input.bracketId }, include: { rates: true } });
    if (!bracket) throw new AppError("That bracket was not found.");
    if (bracket.retiredAt) throw new AppError("A retired bracket cannot get a new rate.");
    const latest = bracket.rates.map((r) => day(r.effectiveFrom)).sort().at(-1);
    if (latest && input.effectiveFrom <= latest) throw new AppError(`The new rate must start after ${latest}, when the current rate starts.`);
    await db.gstRate.createMany({ data: { id: randomUUID(), bracketId: bracket.id, rateBp: input.rateBp, effectiveFrom: new Date(input.effectiveFrom) } });
    await recordAudit(db, { actorId: actor.userId, action: "gst.rate_added", entityType: "gst_bracket", entityId: bracket.id, after: { name: bracket.name, rateBp: input.rateBp, effectiveFrom: input.effectiveFrom } });
  }).finally(clearCache);
}

/** A bracket in use is retired, not erased. A retired bracket is not offered for new rooms. */
export async function setRetired(actor: Actor, bracketId: string, retired: boolean): Promise<void> {
  assertSuperUser(actor);
  await withDb({ userId: actor.userId }, async (db) => {
    const rule = await readRule(db);
    if (retired && (rule.belowBracketId === bracketId || rule.aboveBracketId === bracketId)) {
      throw new AppError("The suggestion rule uses this bracket. Change the rule first.");
    }
    const { count } = await db.gstBracket.updateMany({ where: { id: bracketId }, data: { retiredAt: retired ? new Date() : null } });
    if (count !== 1) throw new AppError("That bracket was not found.");
    await recordAudit(db, { actorId: actor.userId, action: retired ? "gst.bracket_retired" : "gst.bracket_restored", entityType: "gst_bracket", entityId: bracketId });
  }).finally(clearCache);
}

export async function setRule(actor: Actor, input: SuggestionRule): Promise<void> {
  assertSuperUser(actor);
  if (!Number.isSafeInteger(input.thresholdPaise) || input.thresholdPaise < 0) throw new AppError("Enter the price limit in rupees.");
  await withDb({ userId: actor.userId }, async (db) => {
    const brackets = await readBrackets(db);
    for (const id of [input.belowBracketId, input.aboveBracketId]) {
      const found = brackets.find((b) => b.id === id);
      if (!found) throw new AppError("Choose brackets from the list.");
      if (found.retired) throw new AppError("A retired bracket cannot be used in the rule.");
    }
    const before = await readRule(db);
    await db.gstRule.updateMany({ data: { thresholdPaise: BigInt(input.thresholdPaise), belowBracketId: input.belowBracketId, aboveBracketId: input.aboveBracketId, updatedAt: new Date() } });
    await recordAudit(db, { actorId: actor.userId, action: "gst.rule_changed", entityType: "gst_rule", before: { ...before }, after: { ...input } });
  }).finally(clearCache);
}
