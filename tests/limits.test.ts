import { randomUUID } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";
import type { Actor } from "@/server/auth";
import { exportCsv } from "@/server/export";
import { getGstSummary } from "@/server/gst-summary";
import { getUsage } from "@/server/limits";
import { listBrackets } from "@/server/gst";
import { setHotelPlan, updatePlan, listPlans } from "@/server/plans";
import { getReport } from "@/server/reports";
import { createRoomType, createRooms, updateRoom } from "@/server/rooms";
import { addManager, removeManager } from "@/server/staff";
import { dayOf } from "@/shared/offline";
import { reportsFrom } from "@/shared/limits";
import { createHotel, createSuperUser, newEmail, type TestHotel } from "./helpers";

describe("the earliest day a report can start", () => {
  it("is as many months back as the plan allows, on the same day of the month", () => {
    expect(reportsFrom({ reportMonths: 3 }, "2026-12-25")).toBe("2026-09-25");
    expect(reportsFrom({ reportMonths: 12 }, "2026-12-25")).toBe("2025-12-25");
    expect(reportsFrom({ reportMonths: 1 }, "2027-03-31")).toBe("2027-02-28");
    expect(reportsFrom({ reportMonths: null }, "2026-12-25")).toBeNull();
  });
});

let superUser: Actor;
let hotel: TestHotel;
let owner: Actor;
let rate: { below: string };
const today = dayOf(new Date(), "Asia/Kolkata");
const move = (planCode: string, overrides?: Record<string, number | null>) =>
  setHotelPlan(superUser, { hotelId: hotel.id, planCode, startsOn: "2027-01-01", endsOn: null, ...(overrides ? { overrides: { pricePaise: null, roomLimit: null, staffLimit: null, reportMonths: null, ...overrides } } : {}) });
const rooms = (n: number, from = 1, a: Actor = owner) =>
  createRooms(a, Array.from({ length: n }, (_, i) => ({ number: `R${from + i}`, roomTypeId: type, pricePaise: 100_000, gstBracketId: rate.below })));
let type = "";

beforeAll(async () => {
  superUser = await createSuperUser();
  hotel = await createHotel(superUser, "Limit Hotel");
  owner = await hotel.owner();
  rate = { below: (await listBrackets(owner)).rule.belowBracketId };
  type = await createRoomType(owner, { name: "Double" });
});

describe("room limits", () => {
  it("refuses rooms above the plan's limit, including a bulk add, and says how many fit", async () => {
    await move("starter"); // 10 rooms
    await rooms(8);
    await expect(rooms(3, 100)).rejects.toThrow(/Starter plan allows 10 rooms and you have 8\. You can add 2 more, not 3/);
    await rooms(2, 200); // exactly the limit
    await expect(rooms(1, 300)).rejects.toThrow("You cannot add more");
    expect((await getUsage(owner)).rooms).toEqual({ used: 10, limit: 10 });
  });
  it("deletes nothing on a smaller plan, and only blocks adding more", async () => {
    await move("enterprise", { roomLimit: 5 });
    expect((await getUsage(owner)).rooms).toEqual({ used: 10, limit: 5 });
    await expect(rooms(1, 400)).rejects.toThrow("allows 5 rooms and you have 10");
    // changing an existing room still works, and a bigger plan lets rooms in again
    await move("growth"); // 40
    await rooms(1, 500);
    expect((await getUsage(owner)).rooms.used).toBe(11);
  });
  it("lets an Enterprise hotel's own limit and no limit work", async () => {
    await move("enterprise", { roomLimit: 12 });
    await rooms(1, 600);
    await expect(rooms(1, 700)).rejects.toThrow("allows 12 rooms");
    await move("enterprise"); // no limit at all
    await rooms(3, 800);
    expect((await getUsage(owner)).rooms).toEqual({ used: 15, limit: null });
  });
  it("does not count hidden rooms", async () => {
    await move("starter");
    expect((await getUsage(owner)).rooms.limit).toBe(10);
    const all = await (await import("@/server/rooms")).listRooms(owner);
    for (const r of all.slice(0, 6)) await updateRoom(owner, r.id, { hidden: true });
    expect((await getUsage(owner)).rooms.used).toBe(9);
    await rooms(1, 900);
    for (const r of all.slice(0, 6)) await updateRoom(owner, r.id, { hidden: false });
  });
});

describe("staff limits", () => {
  it("refuses a manager above the plan's limit, and counts managers who still work here", async () => {
    await move("starter"); // 2 staff; the helper already added one manager
    const added = await addManager(owner, { name: "Second", email: newEmail() });
    expect(added.temporaryPassword).toBeTruthy();
    await expect(addManager(owner, { name: "Third", email: newEmail() })).rejects.toThrow(/Starter plan allows 2 managers and you have 2/);
    expect((await getUsage(owner)).staff).toEqual({ used: 2, limit: 2 });
    await removeManager(owner, hotel.managerId);
    expect((await getUsage(owner)).staff.used).toBe(1);
    await addManager(owner, { name: "Third", email: newEmail() });
    await move("pro"); // no staff limit
    await addManager(owner, { name: "Fourth", email: newEmail() });
  });
  it("refuses bringing a removed manager back above the limit", async () => {
    await move("starter");
    const email = `${randomUUID()}@example.com`;
    await move("pro");
    await addManager(owner, { name: "Again", email });
    const members = await import("./helpers").then((h) => h.admin.query("select user_id from hms.hotel_members m join hms.users u on u.id = m.user_id where u.email = $1", [email]));
    await removeManager(owner, members.rows[0].user_id);
    await move("starter");
    await expect(addManager(owner, { name: "Again", email })).rejects.toThrow("allows 2 managers");
    await move("pro");
  });
});

describe("report history and export", () => {
  it("follows the plan: 3 months, 1 year or all", async () => {
    const from = (months: number) => reportsFrom({ reportMonths: months }, today)!;
    await move("starter"); // 3 months
    await expect(getReport(owner, { from: reportsFrom({ reportMonths: 4 }, today)!, to: today })).rejects.toThrow(/last 3 months/);
    await getReport(owner, { from: from(3), to: today });
    await expect(getGstSummary(owner, { from: from(4), to: today })).rejects.toThrow("last 3 months");
    await move("growth"); // 12 months
    await getReport(owner, { from: from(12), to: today });
    await expect(getReport(owner, { from: from(13), to: today })).rejects.toThrow("last 12 months");
    await move("pro"); // all
    await getReport(owner, { from: "2020-01-01", to: "2020-12-31" });
  });
  it("allows CSV export from Growth up", async () => {
    await move("starter");
    await expect(exportCsv(owner, "report", { from: today, to: today })).rejects.toThrow(/not part of the Starter plan/);
    await move("growth");
    expect((await exportCsv(owner, "report", { from: today, to: today })).csv).toContain("Revenue");
    expect((await getUsage(owner)).csvExport).toBe(true);
  });
  it("follows an edit of the plan at once", async () => {
    await move("starter");
    const starter = (await listPlans(superUser)).find((p) => p.code === "starter")!;
    await updatePlan(superUser, { ...starter, features: ["csv_export"] });
    try { expect((await exportCsv(owner, "expenses", { from: today, to: today })).filename).toContain("expenses"); }
    finally { await updatePlan(superUser, starter); }
    await expect(exportCsv(owner, "expenses", { from: today, to: today })).rejects.toThrow("not part of");
  });
});
