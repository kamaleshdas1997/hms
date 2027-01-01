import { and, asc, count, desc, eq, gte, lte, ne, type SQL } from "drizzle-orm";
import { recordAudit } from "./audit";
import { assertReady, assertWritable, scopeOf, type Actor } from "./auth";
import { withDb, type Db } from "./db";
import { assertHistoryAllowed } from "./limits";
import { AppError, ForbiddenError } from "./errors";
import { expenseCategories, expenses } from "./schema";
import { expenseRequestSchema, STARTER_CATEGORIES, type ExpenseCategoryRecord, type ExpenseRecord } from "@/shared/expenses";
import { rangeProblem, type Range } from "@/shared/reports";

// The date columns are plain "YYYY-MM-DD" text.
const dateOf = (day: string) => day;
const dayOf = (value: string) => value;

/** Running costs are the owner's alone: the report permission, which only the owner can hold, is needed for everything here. */
function owner(actor: Actor) {
  assertReady(actor);
  if (!actor.hotel) throw new AppError("Choose a hotel first.");
  if (!actor.permissions.has("report.view")) throw new ForbiddenError();
  return actor.hotel;
}

const toCategory = (c: { id: string; name: string; hiddenAt: Date | null }): ExpenseCategoryRecord => ({ id: c.id, name: c.name, hidden: c.hiddenAt !== null });
type Row = typeof expenses.$inferSelect & { category: { name: string } };
const toExpense = (e: Row): ExpenseRecord => ({
  id: e.id, categoryId: e.categoryId, categoryName: e.category.name, spentOn: dayOf(e.spentOn), amountPaise: e.amountPaise, note: e.note, hidden: e.hiddenAt !== null,
});

/** Expenses with the name of their category, in one query, newest first. */
async function withCategory(db: Db, where: SQL | undefined): Promise<Row[]> {
  const rows = await db.select({ expense: expenses, categoryName: expenseCategories.name }).from(expenses)
    .innerJoin(expenseCategories, eq(expenseCategories.id, expenses.categoryId)).where(where).orderBy(desc(expenses.spentOn), desc(expenses.createdAt));
  return rows.map((r) => ({ ...r.expense, category: { name: r.categoryName } }));
}

/** Starter categories are made the first time the owner opens expenses. */
async function ensureCategories(db: Db, hotelId: string): Promise<void> {
  if (((await db.select({ n: count() }).from(expenseCategories))[0]?.n ?? 0) > 0) return;
  const { randomUUID } = await import("node:crypto");
  await db.insert(expenseCategories).values(STARTER_CATEGORIES.map((name) => ({ id: randomUUID(), hotelId, name, nameKey: name.toLowerCase() }))).onConflictDoNothing();
}

export async function listCategories(actor: Actor): Promise<ExpenseCategoryRecord[]> {
  const hotel = owner(actor);
  return withDb(scopeOf(actor), async (db) => {
    await ensureCategories(db, hotel.id);
    return (await db.select().from(expenseCategories).orderBy(asc(expenseCategories.createdAt), asc(expenseCategories.name))).map(toCategory);
  });
}

/** Expenses with a date in the period, newest first. Hidden ones are included so that they can be brought back. */
export async function listExpenses(actor: Actor, range: Range): Promise<ExpenseRecord[]> {
  owner(actor);
  const problem = rangeProblem(range);
  if (problem) throw new AppError(problem);
  await assertHistoryAllowed(actor, range);
  const rows = await withDb(scopeOf(actor), (db) =>
    withCategory(db, and(gte(expenses.spentOn, dateOf(range.from)), lte(expenses.spentOn, dateOf(range.to)))),
  );
  return rows.map(toExpense);
}

/** One change to expenses or categories. The same id sent twice does the same thing once. */
export async function changeExpenses(actor: Actor, input: unknown): Promise<{ expense?: ExpenseRecord; category?: ExpenseCategoryRecord }> {
  assertWritable(actor);
  const hotel = owner(actor);
  const parsed = expenseRequestSchema.safeParse(input);
  if (!parsed.success) throw new AppError(parsed.error.issues[0]?.message ?? "Check the details and try again.");
  const req = parsed.data;
  return withDb(scopeOf(actor), async (db) => {
    const audit = (action: string, entityType: string, entityId: string, before: unknown, after: unknown) =>
      recordAudit(db, { actorId: actor.userId, hotelId: hotel.id, action, entityType, entityId, before: before as never, after: after as never });
    const category = async (id: string) => {
      const [c] = await db.select().from(expenseCategories).where(eq(expenseCategories.id, id)).limit(1);
      if (!c) throw new AppError("That category was not found.");
      return c;
    };

    if (req.action === "add_category") {
      const key = req.name.toLowerCase();
      const [existing] = await db.select().from(expenseCategories).where(eq(expenseCategories.id, req.id)).limit(1);
      if (existing) return { category: toCategory(existing) };
      if ((await db.select({ id: expenseCategories.id }).from(expenseCategories).where(eq(expenseCategories.nameKey, key)).limit(1))[0]) throw new AppError("There is already a category with that name.");
      if ((await db.insert(expenseCategories).values({ id: req.id, hotelId: hotel.id, name: req.name, nameKey: key })).rowCount !== 1) throw new ForbiddenError();
      await audit("expense_category.added", "expense_category", req.id, null, { name: req.name });
      return { category: toCategory(await category(req.id)) };
    }

    if (req.action === "update_category") {
      const before = await category(req.id);
      const data: Partial<typeof expenseCategories.$inferInsert> = {};
      if (req.name !== undefined && req.name !== before.name) {
        const key = req.name.toLowerCase();
        if ((await db.select({ id: expenseCategories.id }).from(expenseCategories).where(and(eq(expenseCategories.nameKey, key), ne(expenseCategories.id, req.id))).limit(1))[0]) throw new AppError("There is already a category with that name.");
        data.name = req.name;
        data.nameKey = key;
      }
      if (req.hidden !== undefined && req.hidden !== (before.hiddenAt !== null)) data.hiddenAt = req.hidden ? new Date() : null;
      if (Object.keys(data).length > 0) {
        if ((await db.update(expenseCategories).set(data).where(eq(expenseCategories.id, req.id))).rowCount !== 1) throw new ForbiddenError();
        const after = await category(req.id);
        await audit("expense_category.changed", "expense_category", req.id, { name: before.name, hidden: before.hiddenAt !== null }, { name: after.name, hidden: after.hiddenAt !== null });
        return { category: toCategory(after) };
      }
      return { category: toCategory(before) };
    }

    const load = async (id: string) => (await withCategory(db, eq(expenses.id, id)))[0];
    if (req.action === "add_expense") {
      const existing = await load(req.id);
      if (existing) return { expense: toExpense(existing) };
      const cat = await category(req.categoryId);
      if (cat.hiddenAt) throw new AppError("That category is hidden. Choose another one, or bring it back first.");
      if ((await db.insert(expenses).values({ id: req.id, hotelId: hotel.id, categoryId: req.categoryId, spentOn: dateOf(req.spentOn), amountPaise: req.amountPaise, note: req.note.trim(), createdBy: actor.userId })).rowCount !== 1) throw new ForbiddenError();
      await audit("expense.added", "expense", req.id, null, { category: cat.name, spentOn: req.spentOn, amountPaise: req.amountPaise, note: req.note.trim() });
      return { expense: toExpense((await load(req.id))!) };
    }

    // update_expense: correct it, or hide it (or bring it back).
    const before = await load(req.id);
    if (!before) throw new AppError("That expense was not found.");
    const data: Partial<typeof expenses.$inferInsert> = {};
    if (req.categoryId !== undefined && req.categoryId !== before.categoryId) {
      if ((await category(req.categoryId)).hiddenAt) throw new AppError("That category is hidden. Choose another one, or bring it back first.");
      data.categoryId = req.categoryId;
    }
    if (req.spentOn !== undefined) data.spentOn = dateOf(req.spentOn);
    if (req.amountPaise !== undefined) data.amountPaise = req.amountPaise;
    if (req.note !== undefined) data.note = req.note.trim();
    if (req.hidden !== undefined && req.hidden !== (before.hiddenAt !== null)) data.hiddenAt = req.hidden ? new Date() : null;
    if (Object.keys(data).length > 0) {
      if ((await db.update(expenses).set({ ...data, updatedAt: new Date() }).where(eq(expenses.id, req.id))).rowCount !== 1) throw new ForbiddenError();
      const after = (await load(req.id))!;
      const was = toExpense(before), now = toExpense(after);
      await audit(was.hidden !== now.hidden ? (now.hidden ? "expense.hidden" : "expense.restored") : "expense.corrected", "expense", req.id, was, now);
      return { expense: now };
    }
    return { expense: toExpense(before) };
  });
}
