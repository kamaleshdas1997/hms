import { randomUUID } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";
import type { Actor } from "@/server/auth";
import { changeExpenses, listCategories, listExpenses } from "@/server/expenses";
import { getReport } from "@/server/reports";
import { admin, createHotel, createSuperUser, type TestHotel } from "./helpers";
import { profitPaise, summariseExpenses } from "@/shared/expenses";

describe("expense totals", () => {
  const list = [
    { categoryId: "e", categoryName: "Electricity", amountPaise: 1_200_000, hidden: false },
    { categoryId: "s", categoryName: "Salaries", amountPaise: 5_000_000, hidden: false },
    { categoryId: "e", categoryName: "Electricity", amountPaise: 300_000, hidden: false },
    { categoryId: "s", categoryName: "Salaries", amountPaise: 999_999, hidden: true },
  ];
  it("adds up by category, biggest first, and leaves hidden ones out", () => {
    expect(summariseExpenses(list)).toEqual({
      totalPaise: 6_500_000,
      byCategory: [{ categoryId: "s", name: "Salaries", totalPaise: 5_000_000 }, { categoryId: "e", name: "Electricity", totalPaise: 1_500_000 }],
    });
  });
  it("takes profit as net income less expenses, and it can be a loss", () => {
    expect(profitPaise(10_000_000, 6_500_000)).toBe(3_500_000);
    expect(profitPaise(1_000_000, 6_500_000)).toBe(-5_500_000);
  });
});

let hotel: TestHotel;
let owner: Actor;
let manager: Actor;
const range = { from: "2027-03-01", to: "2027-03-31" };
const add = (categoryId: string, o: Record<string, unknown> = {}, actor = owner) =>
  changeExpenses(actor, { action: "add_expense", id: randomUUID(), categoryId, spentOn: "2027-03-10", amountPaise: 100_000, note: "", ...o });

beforeAll(async () => {
  hotel = await createHotel(await createSuperUser(), "Expense Hotel");
  owner = await hotel.owner();
  manager = await hotel.manager();
});

describe("expenses", () => {
  it("starts with usual categories that the owner can add to, rename and hide", async () => {
    const start = await listCategories(owner);
    expect(start.map((c) => c.name)).toContain("Electricity");
    const id = randomUUID();
    const added = await changeExpenses(owner, { action: "add_category", id, name: "  Guest   welcome  " });
    expect(added.category).toEqual({ id, name: "Guest welcome", hidden: false });
    expect((await changeExpenses(owner, { action: "add_category", id, name: "Guest welcome" })).category!.id).toBe(id); // same id again: no second one
    await expect(changeExpenses(owner, { action: "add_category", id: randomUUID(), name: "guest WELCOME" })).rejects.toThrow("already a category");
    const renamed = await changeExpenses(owner, { action: "update_category", id, name: "Welcome gifts" });
    expect(renamed.category!.name).toBe("Welcome gifts");
    await expect(changeExpenses(owner, { action: "update_category", id, name: "Electricity" })).rejects.toThrow("already a category");
    expect((await changeExpenses(owner, { action: "update_category", id, hidden: true })).category!.hidden).toBe(true);
    await expect(add(id)).rejects.toThrow("hidden");
    await changeExpenses(owner, { action: "update_category", id, hidden: false });
    await add(id);
  });

  it("adds, corrects and hides an expense, and keeps what it was in the audit log", async () => {
    const cat = (await listCategories(owner)).find((c) => c.name === "Electricity")!;
    const other = (await listCategories(owner)).find((c) => c.name === "Water")!;
    const id = randomUUID();
    const first = await add(cat.id, { id, amountPaise: 250_000, note: "March bill" });
    expect(first.expense).toMatchObject({ categoryName: "Electricity", spentOn: "2027-03-10", amountPaise: 250_000, note: "March bill", hidden: false });
    expect((await add(cat.id, { id, amountPaise: 1 })).expense!.amountPaise).toBe(250_000); // the same id twice is one expense
    const fixed = await changeExpenses(owner, { action: "update_expense", id, amountPaise: 260_000, categoryId: other.id, spentOn: "2027-03-12", note: "Corrected" });
    expect(fixed.expense).toMatchObject({ categoryName: "Water", spentOn: "2027-03-12", amountPaise: 260_000, note: "Corrected" });
    const hidden = await changeExpenses(owner, { action: "update_expense", id, hidden: true });
    expect(hidden.expense!.hidden).toBe(true);
    expect((await listExpenses(owner, range)).find((e) => e.id === id)!.hidden).toBe(true); // still listed, so that it can be brought back
    await changeExpenses(owner, { action: "update_expense", id, hidden: false });
    const log = (await admin.query("select action, before, after from audit_log where entity_id = $1 order by created_at, id", [id])).rows;
    expect(log.map((r) => r.action)).toEqual(["expense.added", "expense.corrected", "expense.hidden", "expense.restored"]);
    expect(log[1].before).toMatchObject({ amountPaise: 250_000, note: "March bill" });
    expect(log[1].after).toMatchObject({ amountPaise: 260_000, note: "Corrected" });
  });

  it("checks what is entered", async () => {
    const cat = (await listCategories(owner))[0]!;
    await expect(add(cat.id, { amountPaise: 0 })).rejects.toThrow("more than zero");
    await expect(add(cat.id, { amountPaise: 1.5 })).rejects.toThrow();
    await expect(add(cat.id, { spentOn: "March" })).rejects.toThrow("date");
    await expect(add(randomUUID())).rejects.toThrow("not found");
    await expect(changeExpenses(owner, { action: "update_expense", id: randomUUID(), amountPaise: 5 })).rejects.toThrow("not found");
    await expect(listExpenses(owner, { from: "2027-04-01", to: "2027-03-01" })).rejects.toThrow();
  });

  it("is for the owner alone", async () => {
    const cat = (await listCategories(owner))[0]!;
    await expect(listCategories(manager)).rejects.toThrow();
    await expect(listExpenses(manager, range)).rejects.toThrow();
    await expect(add(cat.id, {}, manager)).rejects.toThrow();
    await expect(changeExpenses(manager, { action: "add_category", id: randomUUID(), name: "Sneaky" })).rejects.toThrow();
  });

  it("shows profit in the report as net income less the expenses of the period", async () => {
    const h = await createHotel(await createSuperUser(), "Profit Hotel");
    const o = await h.owner();
    const [rent, power] = [(await listCategories(o))[0]!, (await listCategories(o))[1]!];
    await add(rent.id, { amountPaise: 700_000 }, o);
    await add(power.id, { amountPaise: 300_000, spentOn: "2027-03-20" }, o);
    const hiddenOne = (await add(power.id, { amountPaise: 999_999 }, o)).expense!;
    await changeExpenses(o, { action: "update_expense", id: hiddenOne.id, hidden: true });
    await add(power.id, { amountPaise: 123_456, spentOn: "2027-04-02" }, o); // another month
    const report = await getReport(o, range);
    expect(report.expenses.totalPaise).toBe(1_000_000);
    expect(report.expenses.byCategory.map((c) => [c.name, c.totalPaise])).toEqual([[rent.name, 700_000], [power.name, 300_000]]);
    expect(report.netIncomePaise).toBe(0);
    expect(report.profitPaise).toBe(-1_000_000);
    await expect(getReport(await h.manager(), range)).rejects.toThrow();
  });
});
