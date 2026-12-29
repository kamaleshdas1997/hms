"use client";

import { SkeletonPanel } from "@/components/skeleton";
import { useCallback, useEffect, useState } from "react";
import { newId } from "@/local/ids";
import { parseRupees, rupees } from "@/shared/money";
import type { ExpenseCategoryRecord, ExpenseRecord } from "@/shared/expenses";
import type { Range } from "@/shared/reports";
import { Button, Chip, Labeled, List, Notice, StatCard, StatGrid, TableScroll } from "@/components/ui";

const formatDay = (day: string) => new Date(`${day}T00:00:00Z`).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const plain = (paise: number) => (paise / 100).toFixed(2);

async function send(body: Record<string, unknown>): Promise<{ error?: string }> {
  try {
    const reply = await fetch("/api/expenses", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    return reply.ok ? {} : ((await reply.json().catch(() => ({}))) as { error?: string }) || { error: "Could not save." };
  } catch {
    return { error: "You are offline. Expenses can only be saved when there is internet." };
  }
}

/** The owner's running costs for the period. They are saved on the server, so this screen needs the internet. */
export function ExpensesView({ range, today }: { range: Range; today: string }) {
  const [categories, setCategories] = useState<ExpenseCategoryRecord[]>([]);
  const [expenses, setExpenses] = useState<ExpenseRecord[]>([]);
  const [error, setError] = useState("");
  const [loaded, setLoaded] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const [id, setId] = useState(() => newId());
  const [form, setForm] = useState({ categoryId: "", spentOn: today, amount: "", note: "" });
  const [newName, setNewName] = useState("");
  const [renaming, setRenaming] = useState<{ id: string; name: string } | null>(null);
  const [message, setMessage] = useState("");

  const load = useCallback(async () => {
    try {
      const reply = await fetch(`/api/expenses?from=${range.from}&to=${range.to}`, { cache: "no-store" });
      const body = (await reply.json().catch(() => ({}))) as { categories?: ExpenseCategoryRecord[]; expenses?: ExpenseRecord[]; error?: string };
      if (!reply.ok) throw new Error(body.error ?? "Expenses could not be loaded.");
      setCategories(body.categories ?? []);
      setExpenses(body.expenses ?? []);
      setError("");
      setLoaded(true);
    } catch (failure) {
      setError(failure instanceof TypeError ? "You are offline. Expenses need internet." : (failure as Error).message);
    }
  }, [range.from, range.to]);
  useEffect(() => {
    // Opening the page, or changing the period, shows that period's expenses.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load]);

  const open = categories.filter((c) => !c.hidden);
  const categoryId = form.categoryId || open[0]?.id || "";
  const total = expenses.filter((e) => !e.hidden).reduce((s, e) => s + e.amountPaise, 0);

  async function save(event: React.FormEvent) {
    event.preventDefault();
    setMessage("");
    const amountPaise = parseRupees(form.amount);
    if (!amountPaise) return setMessage("Enter the amount in rupees, such as 2500 or 2500.50.");
    const result = await send(editing
      ? { action: "update_expense", id: editing, categoryId, spentOn: form.spentOn, amountPaise, note: form.note }
      : { action: "add_expense", id, categoryId, spentOn: form.spentOn, amountPaise, note: form.note });
    if (result.error) return setMessage(result.error);
    setMessage(editing ? "Expense corrected." : "Expense added.");
    setEditing(null);
    setId(newId());
    setForm({ categoryId, spentOn: form.spentOn, amount: "", note: "" });
    await load();
  }

  const act = async (body: Record<string, unknown>, done: string) => {
    const result = await send(body);
    setMessage(result.error ?? done);
    if (!result.error) await load();
    return !result.error;
  };

  if (!loaded) return error ? <p role="alert">{error}</p> : <SkeletonPanel kind="figures" label="Opening expenses…" />;
  return (
    <section aria-label="Expenses">
      <h3>Expenses</h3>
      <p>Only you can see these. They are taken off net income to show profit in the report. Hiding an expense keeps it on record.</p>
      {error && <Notice tone="warning" role="alert">{error}</Notice>}
      {message && <p role="status">{message}</p>}
      <form onSubmit={save} aria-label={editing ? "Correct expense" : "Add expense"}>
        <Labeled as="div"><label><span>Category</span>
          <select value={categoryId} onChange={(e) => setForm({ ...form, categoryId: e.target.value })}>
            {(editing ? categories : open).map((c) => <option key={c.id} value={c.id}>{c.name}{c.hidden ? " (hidden)" : ""}</option>)}
          </select></label></Labeled>
        <Labeled as="div"><label><span>Date</span><input type="date" value={form.spentOn} onChange={(e) => setForm({ ...form, spentOn: e.target.value })} required /></label></Labeled>
        <Labeled as="div"><label><span>Amount (₹)</span><input inputMode="decimal" value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value })} required /></label></Labeled>
        <Labeled as="div"><label><span>Note</span><input value={form.note} maxLength={500} onChange={(e) => setForm({ ...form, note: e.target.value })} /></label></Labeled>
        <Button type="submit">{editing ? "Save correction" : "Add expense"}</Button>
        {editing && <>{" "}<Button variant="secondary" type="button" onClick={() => { setEditing(null); setForm({ categoryId, spentOn: today, amount: "", note: "" }); }}>Cancel</Button></>}
      </form>

      <StatGrid>
        <StatCard label="Spent in this period" value={rupees(total)} note={`${expenses.filter((e) => !e.hidden).length} ${expenses.filter((e) => !e.hidden).length === 1 ? "expense" : "expenses"}`} />
      </StatGrid>
      {expenses.length === 0 ? <p>No expenses were entered for this period.</p> : (
        <TableScroll tabIndex={0}>
          <table aria-label="Expense list">
            <thead><tr><th>Date</th><th>Category</th><th className="max-md:hidden">Note</th><th>Amount</th><th /></tr></thead>
            <tbody>
              {expenses.map((e) => (
                <tr key={e.id} className={e.hidden ? "text-muted-foreground line-through" : undefined}>
                  <td>{formatDay(e.spentOn)}</td>
                  <td>
                    {e.categoryName}{e.hidden && <> <Chip tone="neutral">Hidden</Chip></>}
                    {e.note && <small className="block text-muted-foreground md:hidden">{e.note}</small>}
                  </td>
                  <td className="max-md:hidden">{e.note}</td>
                  <td>{rupees(e.amountPaise)}</td>
                  <td>
                    <div className="flex flex-wrap justify-end gap-2">
                      {!e.hidden && <Button variant="secondary" type="button" onClick={() => { setEditing(e.id); setForm({ categoryId: e.categoryId, spentOn: e.spentOn, amount: plain(e.amountPaise), note: e.note }); }}>Correct</Button>}
                      <Button variant="secondary" type="button" onClick={() => void act({ action: "update_expense", id: e.id, hidden: !e.hidden }, e.hidden ? "Expense brought back." : "Expense hidden.")}>{e.hidden ? "Bring back" : "Hide"}</Button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableScroll>
      )}

      <h4>Categories</h4>
      <List aria-label="Categories">
        {categories.map((c) => (
          <li key={c.id}>
            {renaming?.id === c.id ? (
              <form onSubmit={async (e) => { e.preventDefault(); if (await act({ action: "update_category", id: c.id, name: renaming.name }, "Category renamed.")) setRenaming(null); }}>
                <label><span className="sr-only">New name of {c.name}</span><input value={renaming.name} maxLength={60} onChange={(e) => setRenaming({ id: c.id, name: e.target.value })} /></label>{" "}
                <Button type="submit">Save name</Button>{" "}<Button variant="secondary" type="button" onClick={() => setRenaming(null)}>Cancel</Button>
              </form>
            ) : (
              <>
                <span>{c.name}{c.hidden ? " (hidden)" : ""}</span>
                <Button variant="secondary" type="button" onClick={() => setRenaming({ id: c.id, name: c.name })}>Rename {c.name}</Button>{" "}
                <Button variant="secondary" type="button" onClick={() => void act({ action: "update_category", id: c.id, hidden: !c.hidden }, c.hidden ? "Category brought back." : "Category hidden.")}>{c.hidden ? `Bring back ${c.name}` : `Hide ${c.name}`}</Button>
              </>
            )}
          </li>
        ))}
      </List>
      <form onSubmit={async (e) => { e.preventDefault(); if (await act({ action: "add_category", id: newId(), name: newName }, "Category added.")) setNewName(""); }} aria-label="Add category">
        <Labeled as="div"><label><span>New category</span><input value={newName} maxLength={60} onChange={(e) => setNewName(e.target.value)} /></label></Labeled>
        <Button type="submit">Add category</Button>
      </form>
    </section>
  );
}
