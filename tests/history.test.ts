import { randomUUID } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";
import type { Actor } from "@/server/auth";
import { changeExpenses, listCategories } from "@/server/expenses";
import { listHistory } from "@/server/history";
import { setHotelPlan } from "@/server/plans";
import { addManager } from "@/server/staff";
import { startSupport } from "@/server/hotels";
import { changes, sentence } from "@/shared/audit-text";
import { actorOf, createHotel, createSuperUser, logInAs, newEmail, PASSWORD, type TestHotel } from "./helpers";

describe("reading the log as sentences", () => {
  it("says who did what", () => {
    expect(sentence({ action: "bill.issue", actorName: "Asha", support: false })).toBe("Asha issued a bill");
    expect(sentence({ action: "some.new_thing", actorName: "Asha", support: false })).toBe("Asha some new thing");
    expect(sentence({ action: "room.updated", actorName: "Ravi", support: true })).toBe("Ravi (app owner's support) changed a room");
  });
  it("shows before and after values", () => {
    expect(changes({ amountPaise: 250_000, note: "a" }, { amountPaise: 260_000, note: "a" })).toEqual(["amount: ₹2,500 → ₹2,600"]);
    expect(changes(null, { name: "Rent", spentOn: "2027-01-01" })).toEqual(["name: Rent", "date: 2027-01-01"]);
  });
});

let superUser: Actor;
let hotel: TestHotel;
let other: TestHotel;
let owner: Actor;
let manager: Actor;

beforeAll(async () => {
  superUser = await createSuperUser();
  hotel = await createHotel(superUser, "History Hotel"); // on the Pro plan
  other = await createHotel(superUser, "History Hotel Two");
  owner = await hotel.owner();
  manager = await hotel.manager();
  const cat = (await listCategories(owner))[0]!;
  await changeExpenses(owner, { action: "add_expense", id: randomUUID(), categoryId: cat.id, spentOn: "2027-03-01", amountPaise: 5_000, note: "one" });
  await addManager(owner, { name: "Third", email: newEmail() });
  await changeExpenses(await other.owner(), { action: "add_category", id: randomUUID(), name: "Other hotel only" });
});

describe("the history screen's data", () => {
  it("shows the owner their own hotel's entries only, newest first", async () => {
    const { entries } = await listHistory(owner);
    expect(entries.length).toBeGreaterThan(3);
    expect(entries.map((e) => e.action)).toEqual(expect.arrayContaining(["expense.added", "manager.added", "hotel.onboarded"]));
    expect(entries.map((e) => e.action)).not.toContain("expense_category.added"); // the other hotel's entry
    const times = entries.map((e) => e.at);
    expect([...times].sort().reverse()).toEqual(times);
  });
  it("filters by person, action and date", async () => {
    const all = (await listHistory(owner)).entries;
    const byOwner = (await listHistory(owner, { userId: owner.userId })).entries;
    expect(byOwner.length).toBeGreaterThan(0);
    expect(byOwner.every((e) => e.actorId === owner.userId)).toBe(true);
    expect((await listHistory(owner, { userId: manager.userId })).entries.every((e) => e.actorId === manager.userId)).toBe(true);
    const added = (await listHistory(owner, { action: "expense.added" })).entries;
    expect(added).toHaveLength(1);
    expect(added[0]).toMatchObject({ actorName: owner.name, after: { amountPaise: 5_000, note: "one" } });
    const today = new Date().toISOString().slice(0, 10);
    const tomorrow = new Date(Date.now() + 2 * 86_400_000).toISOString().slice(0, 10);
    expect((await listHistory(owner, { from: today, to: tomorrow })).entries.length).toBe(all.length);
    expect((await listHistory(owner, { from: "2020-01-01", to: "2020-01-31" })).entries).toEqual([]);
    await expect(listHistory(owner, { from: "soon" })).rejects.toThrow("real dates");
  });
  it("pages through older entries", async () => {
    for (let i = 0; i < 52; i++) await changeExpenses(owner, { action: "add_category", id: randomUUID(), name: `Category ${i}` });
    const first = await listHistory(owner);
    expect(first.entries).toHaveLength(50);
    expect(first.next).toBeTruthy();
    const second = await listHistory(owner, { before: first.next! });
    expect(second.entries.length).toBeGreaterThan(0);
    expect(new Set([...first.entries, ...second.entries].map((e) => e.id)).size).toBe(first.entries.length + second.entries.length);
  });
  it("is the owner's alone, and a plan that does not include it says so", async () => {
    await expect(listHistory(manager)).rejects.toThrow();
    await setHotelPlan(superUser, { hotelId: hotel.id, planCode: "growth", startsOn: "2027-01-01", endsOn: null });
    await expect(listHistory(await hotel.owner())).rejects.toThrow(/not part of the Growth plan/);
    await setHotelPlan(superUser, { hotelId: hotel.id, planCode: "enterprise", startsOn: "2027-01-01", endsOn: null });
    expect((await listHistory(await hotel.owner())).entries.length).toBeGreaterThan(0); // Enterprise has it too
    await setHotelPlan(superUser, { hotelId: hotel.id, planCode: "pro", startsOn: "2027-01-01", endsOn: null });
  });
  it("marks what the super user did while the hotel was open for support", async () => {
    const browser = await logInAs(superUser.email, PASSWORD);
    await startSupport(await actorOf(browser), hotel.id, "Checking a report problem");
    const inside = await actorOf(browser);
    await changeExpenses(inside, { action: "add_category", id: randomUUID(), name: "Added by support" });
    const entries = (await listHistory(await hotel.owner())).entries;
    const marked = entries.find((e) => e.action === "expense_category.added" && e.support);
    expect(marked).toBeTruthy();
    expect(sentence(marked!)).toContain("app owner's support");
    expect(sentence(marked!)).toBe("The app owner's support added an expense category"); // the support person's own name is not shown to the hotel
    // the owner's own entries are not marked
    expect(entries.filter((e) => e.actorId === owner.userId).every((e) => !e.support)).toBe(true);
  });
});
