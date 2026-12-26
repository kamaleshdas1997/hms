import { randomUUID } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";
import type { Actor } from "@/server/auth";
import { saveBooking } from "@/server/bookings";
import { withDb } from "@/server/db";
import { exportFormC } from "@/server/form-c";
import { listBrackets } from "@/server/gst";
import { listGuests, saveGuest } from "@/server/guests";
import { createRoomType, createRooms } from "@/server/rooms";
import { buildNights, type BookingData } from "@/shared/bookings";
import { FORM_C_NOTICE, foreignProblem, isForeign } from "@/shared/foreign-guest";
import { admin, createHotel, createSuperUser, type TestHotel } from "./helpers";

let hotel: TestHotel;
let other: TestHotel;
let owner: Actor;
let roomId = "";

beforeAll(async () => {
  const superUser = await createSuperUser();
  hotel = await createHotel(superUser, "Form C Hotel");
  other = await createHotel(superUser, "Form C Other");
  owner = await hotel.owner();
  const { rule } = await listBrackets(owner);
  const type = await createRoomType(owner, { name: "Double" });
  roomId = (await createRooms(owner, [{ number: "101", roomTypeId: type, pricePaise: 200_000, gstBracketId: rule.belowBracketId }]))[0]!;
});

const run = <T>(actor: Actor, fn: (db: Parameters<Parameters<typeof withDb>[1]>[0]) => Promise<T>) => withDb({ userId: actor.userId, hotelId: actor.hotel!.id }, fn);
const complete = {
  nationality: "Japanese", dateOfBirth: "1985-04-02", addressAbroad: "1-2-3 Shibuya, Tokyo", passportNo: "TK1234567", passportIssueDate: "2020-01-05",
  passportExpiry: "2030-01-04", passportIssuePlace: "Tokyo", visaNo: "V99887", visaType: "Tourist", visaExpiry: "2027-06-30",
  arrivedIndiaOn: "2027-03-01", arrivalPort: "Delhi", purposeOfVisit: "Tourism",
};
async function stayWith(guestId: string, name: string, checkIn: string, checkOut: string, actor = owner) {
  const id = randomUUID();
  const booking: BookingData = {
    id, status: "booked", guestName: name, guestPhone: "1", guestAddress: "", checkIn, checkOut, guests: [{ guestId, main: true }],
    nights: buildNights({ room: { id: roomId, pricePaise: 200_000, deductions: [] }, bracket: { rates: [{ effectiveFrom: "2017-07-01", rateBp: 500 }] }, settings: { gstRegistered: false, pricesIncludeGst: false }, checkIn, checkOut }),
  };
  await run(actor, (db) => saveBooking(db, actor, booking));
  return id;
}

describe("details of a foreign guest", () => {
  it("an Indian guest needs nothing more, and a foreign guest needs the passport and visa details", () => {
    expect(isForeign("Indian")).toBe(false);
    expect(isForeign("")).toBe(false);
    expect(isForeign("French")).toBe(true);
    expect(foreignProblem({ nationality: "Indian" })).toBeNull();
    expect(foreignProblem({ nationality: "Japanese" })).toContain("date of birth");
    expect(foreignProblem({ ...complete })).toBeNull();
    expect(foreignProblem({ ...complete, passportNo: "" })).toContain("passport number");
    expect(foreignProblem({ ...complete, visaExpiry: "soon" })).toContain("must be a date");
  });

  it("the server refuses a foreign guest with details missing, and keeps a complete one", async () => {
    const id = randomUUID();
    await expect(run(owner, (db) => saveGuest(db, owner, { id, name: "Aiko Sato", phone: "1", nationality: "Japanese" }))).rejects.toThrow("date of birth");
    await run(owner, (db) => saveGuest(db, owner, { id, name: "Aiko Sato", phone: "1", ...complete }));
    expect((await listGuests(owner)).find((g) => g.id === id)).toMatchObject({ nationality: "Japanese", passportNo: "TK1234567" });
    // Taking the details away later is refused too.
    await expect(run(owner, (db) => saveGuest(db, owner, { id, name: "Aiko Sato", phone: "1", ...complete, passportNo: "" }, { ...complete, name: "Aiko Sato", phone: "1", address: "" }))).rejects.toThrow("passport number");
  });
});

describe("the Form C export", () => {
  it("lists foreign guests of the period with their details and the notice, not Indian guests, and logs it", async () => {
    const foreign = randomUUID();
    const indian = randomUUID();
    await run(owner, (db) => saveGuest(db, owner, { id: foreign, name: "Aiko Export", phone: "5", ...complete }));
    await run(owner, (db) => saveGuest(db, owner, { id: indian, name: "Ravi Export", phone: "6" }));
    await stayWith(foreign, "Aiko Export", "2027-05-10", "2027-05-12");
    await stayWith(indian, "Ravi Export", "2027-05-13", "2027-05-14");
    const { csv, incomplete } = await exportFormC(owner, { from: "2027-05-01", to: "2027-05-31" });
    expect(csv.startsWith("\uFEFF")).toBe(true);
    expect(csv).toContain(FORM_C_NOTICE.slice(0, 40));
    expect(csv).toContain("Aiko Export");
    expect(csv).toContain("TK1234567");
    expect(csv).toContain("Delhi");
    expect(csv).not.toContain("Ravi Export");
    expect(incomplete).toEqual([]);
    const one = await exportFormC(owner, { guestId: foreign });
    expect(one.csv).toContain("Aiko Export");
    await expect(exportFormC(owner, { guestId: indian })).rejects.toThrow("not a foreign guest");
    const log = (await admin.query("select after from hms.audit_log where action = 'form_c.export' and hotel_id = $1 order by created_at", [hotel.id])).rows;
    expect(log.map((r) => r.after.guests)).toEqual([1, 1]);
  });

  it("is only for people who may view ID details, and shows another hotel's guests to nobody", async () => {
    const without = { ...owner, permissions: new Set([...owner.permissions].filter((p) => p !== "guest.view_id")) } as Actor;
    await expect(exportFormC(without, { from: "2027-05-01", to: "2027-05-31" })).rejects.toThrow("permission");
    const stranger = await other.owner();
    const { csv } = await exportFormC(stranger, { from: "2027-05-01", to: "2027-05-31" });
    expect(csv).not.toContain("Aiko Export");
    await expect(exportFormC(stranger, { guestId: randomUUID() })).rejects.toThrow();
  });

  it("makes text that a spreadsheet could run as a formula safe", async () => {
    const id = randomUUID();
    await run(owner, (db) => saveGuest(db, owner, { id, name: "=HYPERLINK(\"x\")", phone: "7", ...complete }));
    await stayWith(id, "=HYPERLINK(\"x\")", "2027-06-10", "2027-06-11");
    const { csv } = await exportFormC(owner, { from: "2027-06-01", to: "2027-06-30" });
    expect(csv).toContain("'=HYPERLINK");
  });
});
