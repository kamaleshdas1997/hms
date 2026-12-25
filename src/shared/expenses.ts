import { z } from "zod";
import type { Paise } from "./money";

export const MAX_EXPENSE_PAISE = 100_000_000_000; // ₹100 crore
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Choose the date of the expense.");
const name = z.string().transform((v) => v.replace(/\s+/g, " ").trim()).pipe(z.string().min(1, "Enter a name for the category.").max(60, "The category name is too long."));
const amount = z.number({ message: "Enter the amount." }).int("Enter the amount in whole paise.").min(1, "The amount must be more than zero.").max(MAX_EXPENSE_PAISE, "That amount is too large.");
const note = z.string().max(500, "The note is too long.").default("");

export const expenseRequestSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("add_expense"), id: z.uuid(), categoryId: z.uuid(), spentOn: day, amountPaise: amount, note }),
  z.object({ action: z.literal("update_expense"), id: z.uuid(), categoryId: z.uuid().optional(), spentOn: day.optional(), amountPaise: amount.optional(), note: z.string().max(500).optional(), hidden: z.boolean().optional() }),
  z.object({ action: z.literal("add_category"), id: z.uuid(), name }),
  z.object({ action: z.literal("update_category"), id: z.uuid(), name: name.optional(), hidden: z.boolean().optional() }),
]);
export type ExpenseRequest = z.infer<typeof expenseRequestSchema>;

export interface ExpenseCategoryRecord { id: string; name: string; hidden: boolean }
export interface ExpenseRecord {
  id: string; categoryId: string; categoryName: string; spentOn: string; amountPaise: Paise; note: string; hidden: boolean;
}

/** What the report shows next to income: expenses of the period (not hidden ones), by category, and the profit. */
export interface ExpenseSummary {
  totalPaise: Paise;
  byCategory: { categoryId: string; name: string; totalPaise: Paise }[];
}
export function summariseExpenses(list: Pick<ExpenseRecord, "categoryId" | "categoryName" | "amountPaise" | "hidden">[]): ExpenseSummary {
  const by = new Map<string, { categoryId: string; name: string; totalPaise: Paise }>();
  for (const e of list) {
    if (e.hidden) continue;
    const row = by.get(e.categoryId) ?? { categoryId: e.categoryId, name: e.categoryName, totalPaise: 0 };
    row.totalPaise += e.amountPaise;
    by.set(e.categoryId, row);
  }
  const byCategory = [...by.values()].sort((a, b) => b.totalPaise - a.totalPaise || a.name.localeCompare(b.name));
  return { totalPaise: byCategory.reduce((s, r) => s + r.totalPaise, 0), byCategory };
}

/** Profit is net income (revenue less deductions, GST left out) less the expenses of the same period. */
export const profitPaise = (netIncomePaise: Paise, expensesPaise: Paise): Paise => netIncomePaise - expensesPaise;

/** The categories a new hotel starts with. The owner can rename or hide them and add more. */
export const STARTER_CATEGORIES = ["Salaries", "Electricity", "Water", "Housekeeping supplies", "Food and kitchen", "Repairs and maintenance", "Marketing", "Taxes and fees", "Other"] as const;
