import { randomUUID } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";
import type { Actor } from "@/server/auth";
import { createInvoice, getSubscription, listInvoices, listPlanChanges, listPlans, markInvoicePaid, setHotelPlan, updatePlan, voidInvoice } from "@/server/plans";
import { termsOf } from "@/shared/plans";
import { admin, createHotel, createSuperUser, type TestHotel } from "./helpers";

let superUser: Actor;
let hotel: TestHotel;
let owner: Actor;
let manager: Actor;
let other: TestHotel;
let otherOwner: Actor;

beforeAll(async () => {
  superUser = await createSuperUser();
  hotel = await createHotel(superUser, "Plan Hotel");
  other = await createHotel(superUser, "Plan Hotel Two");
  owner = await hotel.owner();
  manager = await hotel.manager();
  otherOwner = await other.owner();
});

const plan = async (code: string) => (await listPlans(superUser)).find((p) => p.code === code)!;

describe("terms of a plan", () => {
  it("lets a hotel's own price and limits take the plan's place", async () => {
    const growth = await plan("growth");
    expect(termsOf(growth)).toMatchObject({ pricePaise: 249_900, roomLimit: 40, staffLimit: 5, reportMonths: 12, custom: false, features: ["csv_export"] });
    expect(termsOf(growth, { pricePaise: 100, roomLimit: null, staffLimit: 9, reportMonths: null })).toMatchObject({ pricePaise: 100, roomLimit: 40, staffLimit: 9, custom: true });
  });
});

describe("editing plans", () => {
  it("lets the super user change price, limits, history and features without code, and audits it", async () => {
    const starter = await plan("starter");
    const changed = await updatePlan(superUser, { ...starter, pricePaise: 119_900, roomLimit: 12, staffLimit: 3, reportMonths: 6, features: ["csv_export"] });
    expect(changed).toMatchObject({ pricePaise: 119_900, roomLimit: 12, staffLimit: 3, reportMonths: 6, features: ["csv_export"] });
    expect(await plan("starter")).toMatchObject({ pricePaise: 119_900 });
    const log = (await admin.query("select before, after from audit_log where action = 'plan.changed' and entity_id = 'starter' order by created_at desc limit 1")).rows[0];
    expect(log.before.pricePaise).toBe(99_900);
    expect(log.after.pricePaise).toBe(119_900);
    await updatePlan(superUser, starter); // back to how it was
  });
  it("can make a limit or the history unlimited, and refuses what makes no sense", async () => {
    const pro = await plan("pro");
    expect((await updatePlan(superUser, { ...pro, roomLimit: null })).roomLimit).toBeNull();
    await updatePlan(superUser, pro);
    await expect(updatePlan(superUser, { ...pro, roomLimit: 0 })).rejects.toThrow("at least 1");
    await expect(updatePlan(superUser, { ...pro, pricePaise: -1 })).rejects.toThrow("negative");
    await expect(updatePlan(superUser, { ...pro, name: "  " })).rejects.toThrow("name");
    await expect(updatePlan(superUser, { ...pro, features: ["teleport"] })).rejects.toThrow();
    await expect(updatePlan(superUser, { ...pro, code: "nope" })).rejects.toThrow("not found");
  });
  it("is the super user's alone", async () => {
    const pro = await plan("pro");
    await expect(updatePlan(owner, { ...pro, pricePaise: 1 })).rejects.toThrow();
    await expect(updatePlan(manager, { ...pro, pricePaise: 1 })).rejects.toThrow();
    expect((await plan("pro")).pricePaise).toBe(pro.pricePaise);
  });
});

describe("a hotel's plan", () => {
  it("starts its history at onboarding, and can be changed with dates and a history", async () => {
    let history = await listPlanChanges(superUser, hotel.id);
    expect(history).toHaveLength(1);
    expect(history[0]).toMatchObject({ planCode: "trial", note: "Hotel onboarded" });
    const sub = await setHotelPlan(superUser, { hotelId: hotel.id, planCode: "growth", startsOn: "2027-01-01", endsOn: "2027-12-31", note: "Paid yearly" });
    expect(sub).toMatchObject({ startedOn: "2027-01-01", endsOn: "2027-12-31", trialEndsOn: null, terms: { planCode: "growth", pricePaise: 249_900, custom: false } });
    history = await listPlanChanges(superUser, hotel.id);
    expect(history.map((h) => h.planCode)).toEqual(["growth", "trial"]);
    expect(history[0]).toMatchObject({ startsOn: "2027-01-01", endsOn: "2027-12-31", note: "Paid yearly", terms: { roomLimit: 40 } });
    // the owner of the hotel can read its plan and history, a manager and another hotel cannot
    expect((await getSubscription(owner, hotel.id))!.terms.planCode).toBe("growth");
    expect((await listPlanChanges(owner, hotel.id)).length).toBe(2);
    await expect(listPlanChanges(manager, hotel.id)).rejects.toThrow();
    await expect(getSubscription(otherOwner, hotel.id)).rejects.toThrow();
    await expect(setHotelPlan(owner, { hotelId: hotel.id, planCode: "pro", startsOn: "2027-01-01", endsOn: null })).rejects.toThrow();
  });

  it("keeps the terms of a past change when the plan's price changes later", async () => {
    const growth = await plan("growth");
    await updatePlan(superUser, { ...growth, pricePaise: 300_000 });
    try {
      const history = await listPlanChanges(superUser, hotel.id);
      expect(history[0]!.terms.pricePaise).toBe(249_900);
      expect((await getSubscription(superUser, hotel.id))!.terms.pricePaise).toBe(300_000); // a hotel without its own price follows the plan from now on
    } finally { await updatePlan(superUser, growth); }
  });

  it("gives an Enterprise hotel its own limits and price, and nobody else", async () => {
    await expect(setHotelPlan(superUser, { hotelId: hotel.id, planCode: "growth", startsOn: "2027-02-01", endsOn: null, overrides: { pricePaise: 1, roomLimit: null, staffLimit: null, reportMonths: null } })).rejects.toThrow("Enterprise");
    const sub = await setHotelPlan(superUser, { hotelId: other.id, planCode: "enterprise", startsOn: "2027-02-01", endsOn: null, overrides: { pricePaise: 900_000, roomLimit: 250, staffLimit: null, reportMonths: null } });
    expect(sub.terms).toMatchObject({ planCode: "enterprise", pricePaise: 900_000, roomLimit: 250, staffLimit: null, custom: true });
    expect(sub.overrides).toEqual({ pricePaise: 900_000, roomLimit: 250, staffLimit: null, reportMonths: null });
    expect((await listPlanChanges(superUser, other.id))[0]!.terms).toMatchObject({ roomLimit: 250, custom: true });
    // moving back to a standard plan drops the agreed terms
    const back = await setHotelPlan(superUser, { hotelId: other.id, planCode: "starter", startsOn: "2027-03-01", endsOn: null });
    expect(back.overrides).toEqual({ pricePaise: null, roomLimit: null, staffLimit: null, reportMonths: null });
  });

  it("checks the dates and the plan", async () => {
    await expect(setHotelPlan(superUser, { hotelId: hotel.id, planCode: "growth", startsOn: "2027-05-01", endsOn: "2027-04-01" })).rejects.toThrow("end date");
    await expect(setHotelPlan(superUser, { hotelId: hotel.id, planCode: "gold", startsOn: "2027-05-01", endsOn: null })).rejects.toThrow("Choose a plan");
    await expect(setHotelPlan(superUser, { hotelId: randomUUID(), planCode: "growth", startsOn: "2027-05-01", endsOn: null })).rejects.toThrow("no plan");
  });
});

describe("invoices", () => {
  it("copies the amount in when made, so a later price change does not alter it", async () => {
    await setHotelPlan(superUser, { hotelId: hotel.id, planCode: "growth", startsOn: "2027-01-01", endsOn: null });
    const id = randomUUID();
    const invoice = await createInvoice(superUser, { id, hotelId: hotel.id, periodStart: "2027-01-01", periodEnd: "2027-01-31" });
    expect(invoice).toMatchObject({ planCode: "growth", amountPaise: 249_900, status: "due", paidOn: null, gateway: null, gatewayRef: null, hotelName: "Plan Hotel" });
    expect((await createInvoice(superUser, { id, hotelId: hotel.id, periodStart: "2027-01-01", periodEnd: "2027-01-31", amountPaise: 1 })).amountPaise).toBe(249_900); // same id again
    const growth = await plan("growth");
    await updatePlan(superUser, { ...growth, pricePaise: 999_900 });
    try {
      expect((await listInvoices(superUser, hotel.id)).find((i) => i.id === id)!.amountPaise).toBe(249_900);
      expect((await createInvoice(superUser, { id: randomUUID(), hotelId: hotel.id, periodStart: "2027-02-01", periodEnd: "2027-02-28" })).amountPaise).toBe(999_900);
    } finally { await updatePlan(superUser, growth); }
  });

  it("uses an amount given by hand, and needs one when the plan has no price", async () => {
    const enterprise = await setHotelPlan(superUser, { hotelId: other.id, planCode: "enterprise", startsOn: "2027-04-01", endsOn: null });
    expect(enterprise.terms.pricePaise).toBeNull();
    await expect(createInvoice(superUser, { id: randomUUID(), hotelId: other.id, periodStart: "2027-04-01", periodEnd: "2027-04-30" })).rejects.toThrow("no set price");
    expect((await createInvoice(superUser, { id: randomUUID(), hotelId: other.id, periodStart: "2027-04-01", periodEnd: "2027-04-30", amountPaise: 800_000 })).amountPaise).toBe(800_000);
    await expect(createInvoice(superUser, { id: randomUUID(), hotelId: other.id, periodStart: "2027-05-01", periodEnd: "2027-04-30", amountPaise: 1 })).rejects.toThrow("end of the period");
  });

  it("is marked paid by hand, once, and a paid or cancelled invoice is not changed again", async () => {
    const id = randomUUID();
    await createInvoice(superUser, { id, hotelId: hotel.id, periodStart: "2027-03-01", periodEnd: "2027-03-31", amountPaise: 5_000 });
    const paid = await markInvoicePaid(superUser, { id, paidOn: "2027-03-05", note: "UTR 12345" });
    expect(paid).toMatchObject({ status: "paid", paidOn: "2027-03-05", paidNote: "UTR 12345", amountPaise: 5_000 });
    expect((await markInvoicePaid(superUser, { id, paidOn: "2027-03-06", note: "again" })).paidOn).toBe("2027-03-05");
    await expect(voidInvoice(superUser, id)).rejects.toThrow("paid invoice");
    const mistake = randomUUID();
    await createInvoice(superUser, { id: mistake, hotelId: hotel.id, periodStart: "2027-06-01", periodEnd: "2027-06-30", amountPaise: 1 });
    expect((await voidInvoice(superUser, mistake)).status).toBe("void");
    await expect(markInvoicePaid(superUser, { id: mistake, paidOn: "2027-06-02" })).rejects.toThrow("cancelled");
    const log = (await admin.query("select action from audit_log where entity_id = $1 order by created_at", [id])).rows;
    expect(log.map((r) => r.action)).toEqual(["invoice.created", "invoice.paid"]);
  });

  it("can be read by the owner of the hotel, and by nobody else", async () => {
    const mine = await listInvoices(owner);
    expect(mine.length).toBeGreaterThan(0);
    expect(mine.every((i) => i.hotelId === hotel.id)).toBe(true);
    await expect(listInvoices(manager)).rejects.toThrow();
    expect((await listInvoices(otherOwner)).every((i) => i.hotelId === other.id)).toBe(true);
    await expect(createInvoice(owner, { id: randomUUID(), hotelId: hotel.id, periodStart: "2027-01-01", periodEnd: "2027-01-31", amountPaise: 1 })).rejects.toThrow();
    await expect(markInvoicePaid(owner, { id: randomUUID(), paidOn: "2027-01-01" })).rejects.toThrow();
  });

  it("has room for a gateway's reference, so adding one needs no new columns", async () => {
    const cols = (await admin.query("select column_name from information_schema.columns where table_schema = 'hms' and table_name = 'invoices'")).rows.map((r) => r.column_name);
    expect(cols).toEqual(expect.arrayContaining(["gateway", "gateway_ref", "status", "amount_paise", "period_start", "period_end", "plan_code", "hotel_id"]));
  });
});
