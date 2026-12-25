import { randomUUID } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";
import type { Actor } from "@/server/auth";
import { createBooking } from "@/server/bookings";
import { listBrackets } from "@/server/gst";
import { loadPlanAccess } from "@/server/plan-state";
import { listPlans, setHotelPlan, updatePlan } from "@/server/plans";
import { createRoomType, createRooms } from "@/server/rooms";
import { addManager } from "@/server/staff";
import { updateProfile } from "@/server/hotel-profile";
import { changeExpenses } from "@/server/expenses";
import "@/server/sync-handlers";
import { applyChanges } from "@/server/sync";
import { allowedWhenReadOnly, planAccess, planNotice } from "@/shared/access";
import { dayOf } from "@/shared/offline";
import { admin, createHotel, createSuperUser, newDevice, newEmail, type TestHotel } from "./helpers";

describe("the state of a plan", () => {
  const plan = { endsOn: "2027-01-31", graceDays: 7 };
  it("is active to the end of its last day, then in grace, then read-only", () => {
    expect(planAccess(plan, "2027-01-31")).toMatchObject({ state: "active", daysLeft: 0 });
    expect(planAccess(plan, "2027-02-01")).toMatchObject({ state: "grace", daysLeft: -1, graceEndsOn: "2027-02-07" });
    expect(planAccess(plan, "2027-02-07").state).toBe("grace");
    expect(planAccess(plan, "2027-02-08").state).toBe("readonly");
    expect(planAccess({ endsOn: null, graceDays: 7 }, "2099-01-01")).toMatchObject({ state: "active", daysLeft: null });
    expect(planAccess({ endsOn: "2027-01-31", graceDays: 0 }, "2027-02-01").state).toBe("readonly");
  });
  it("reminds the owner 7, 3 and 1 days before the end, on the day, and after", () => {
    const say = (today: string, role: "owner" | "manager" = "owner") => planNotice(planAccess(plan, today), role);
    expect(say("2027-01-23")).toBeNull();
    expect(say("2027-01-24")).toContain("ends in 7 days");
    expect(say("2027-01-28")).toContain("ends in 3 days");
    expect(say("2027-01-30")).toContain("ends in 1 day,");
    expect(say("2027-01-31")).toContain("ends today");
    expect(say("2027-02-03")).toContain("until 2027-02-07");
    expect(say("2027-02-09")).toContain("read-only");
    expect(say("2027-02-09", "manager")).toContain("Ask the owner");
  });
  it("lets a stay be finished and money recorded, and nothing else", () => {
    expect(allowedWhenReadOnly("bookings", "checked_in")).toBe(true);
    expect(allowedWhenReadOnly("bookings", "booked")).toBe(false);
    expect(allowedWhenReadOnly("bookings", null)).toBe(false);
    for (const t of ["payments", "bills", "roomStatus"]) expect(allowedWhenReadOnly(t, null)).toBe(true);
    for (const t of ["guests", "idPhotos"]) expect(allowedWhenReadOnly(t, null)).toBe(false);
  });
});

let superUser: Actor;
let hotel: TestHotel;
let rooms: string[] = [];
let type = "";
let below = "";
const back = (days: number) => dayOf(new Date(), "Asia/Kolkata", days);
const plan = (endsOn: string | null, planCode = "growth") => setHotelPlan(superUser, { hotelId: hotel.id, planCode, startsOn: back(-400), endsOn });
const owner = () => hotel.owner();

beforeAll(async () => {
  superUser = await createSuperUser();
  hotel = await createHotel(superUser, "Expiry Hotel");
  const o = await owner();
  below = (await listBrackets(o)).rule.belowBracketId;
  type = await createRoomType(o, { name: "Double" });
  rooms = await createRooms(o, Array.from({ length: 4 }, (_, i) => ({ number: String(101 + i), roomTypeId: type, pricePaise: 200_000, gstBracketId: below })));
});

describe("a hotel whose plan has ended", () => {
  it("ends a trial after its days", async () => {
    const h = await createHotel(superUser, "Trial Hotel");
    await setHotelPlan(superUser, { hotelId: h.id, planCode: "trial", startsOn: "2027-01-01", endsOn: null });
    const o = await h.owner();
    expect((await loadPlanAccess(o, new Date("2027-01-14T06:00:00Z")))!.state).toBe("active"); // the 14th day
    expect((await loadPlanAccess(o, new Date("2027-01-15T06:00:00Z")))!.state).toBe("grace");
    expect((await loadPlanAccess(o, new Date("2027-01-23T06:00:00Z")))!.state).toBe("readonly");
  });

  it("stays fully usable in the grace period", async () => {
    await plan(back(-3)); // ended 3 days ago, 7 days of grace
    const o = await owner();
    expect(o.plan).toMatchObject({ state: "grace" });
    await updateProfile(o, { name: "Expiry Hotel", address: "x", state: "Karnataka", gstRegistered: false, gstin: "", pricesIncludeGst: false, currency: "INR", checkInTime: "14:00", checkOutTime: "11:00", phone: "", email: "" }).catch((e) => { if (/read-only/.test(String(e))) throw e; });
  });

  it("becomes read-only after the grace period: nothing can be added or changed, but it can be read", async () => {
    await plan(back(-30));
    const o = await owner();
    expect(o.plan).toMatchObject({ state: "readonly" });
    await expect(createRooms(o, [{ number: "900", roomTypeId: type, pricePaise: 1, gstBracketId: below }])).rejects.toThrow("read-only");
    await expect(addManager(o, { name: "New", email: newEmail() })).rejects.toThrow("read-only");
    await expect(changeExpenses(o, { action: "add_category", id: randomUUID(), name: "Late" })).rejects.toThrow("read-only");
    await expect(updateProfile(o, {})).rejects.toThrow("read-only");
    const { listRooms } = await import("@/server/rooms");
    expect((await listRooms(o)).length).toBe(4);
  });

  it("holds offline changes for the owner instead of losing them, but lets a checked-in guest be checked out and billed", async () => {
    await plan(back(0)); // active while the stays are made
    const o = await owner();
    const device = await newDevice(o);
    const staying = (await createBooking(o, { id: randomUUID(), roomId: rooms[0]!, checkIn: "2027-05-01", checkOut: "2027-05-03", guestName: "Staying", guestPhone: "1" }));
    await admin.query("update hms.bookings set status = 'checked_in' where id = $1", [staying.id]);
    const waiting = await createBooking(o, { id: randomUUID(), roomId: rooms[1]!, checkIn: "2027-06-01", checkOut: "2027-06-03", guestName: "Waiting", guestPhone: "2" });
    await plan(back(-30));
    const ended = await owner();
    expect(ended.plan!.state).toBe("readonly");
    const send = (table: string, recordId: string, record: Record<string, unknown>) =>
      applyChanges(ended, { ...device, hotelId: hotel.id, sentAt: new Date().toISOString(), changes: [{ id: randomUUID(), table, recordId, op: "put", deviceTime: new Date().toISOString(), record }] });
    const newGuest = await send("guests", randomUUID(), { name: "Late guest", phone: "3" });
    expect(newGuest.results[0]!.status).not.toBe("applied");
    expect(newGuest.results[0]!.reason).toContain("read-only");
    const editWaiting = await send("bookings", waiting.id, { ...waiting, guestName: "Changed" });
    expect(editWaiting.results[0]!.status).not.toBe("applied");
    const { rows: held } = await admin.query("select status, reason from hms.sync_changes where record_id = $1", [waiting.id]);
    expect(held.length).toBe(1); // kept, not lost
    const checkout = await send("bookings", staying.id, { ...staying, status: "checked_out" });
    expect(checkout.results[0]).toMatchObject({ status: "applied" });
    // Renewing restores full use at once.
    await plan(back(400));
    expect((await owner()).plan!.state).toBe("active");
    await createRooms(await owner(), [{ number: "901", roomTypeId: type, pricePaise: 1, gstBracketId: below }]);
  });

  it("is never held back for the super user, and the grace days are the plan's to change", async () => {
    const pro = (await listPlans(superUser)).find((p) => p.code === "pro")!;
    expect(pro.graceDays).toBe(7);
    expect((await updatePlan(superUser, { ...pro, graceDays: 14 })).graceDays).toBe(14);
    await expect(updatePlan(superUser, { ...pro, graceDays: 91 })).rejects.toThrow("at most 90");
    await updatePlan(superUser, pro);
    await plan(back(-30), "pro");
    expect(await loadPlanAccess(await owner())).toMatchObject({ state: "readonly" });
    await plan(null, "pro");
  });
});
