import { randomUUID } from "node:crypto";
import ExcelJS from "exceljs";
import sharp from "sharp";
import { beforeAll, describe, expect, it } from "vitest";
import type { Actor } from "@/server/auth";
import { saveBooking } from "@/server/bookings";
import { countQueries, withDb } from "@/server/db";
import { saveGuest } from "@/server/guests";
import { storeIdPhoto } from "@/server/id-photos";
import { buildPoliceReport, policeReportInfo } from "@/server/police-report";
import { memoryPhotoStore, setPhotoStore } from "@/server/photo-store";
import { createRoomType, createRooms } from "@/server/rooms";
import { storeSignature } from "@/server/signatures";
import { buildNights } from "@/shared/bookings";
import { monthRange, partCount, policeFilename, policeRows, ROWS_PER_PART, type PoliceGuest } from "@/shared/police-report";
import { admin, createHotel, createSuperUser, type TestHotel, inHotel } from "./helpers";

describe("the police register's rows", () => {
  const guest = (id: string, name: string, over: Partial<PoliceGuest> = {}): PoliceGuest => ({
    id, name, phone: "98", address: "MG Road", nationality: "Indian", idType: "aadhaar", idTypeOther: "", idNumber: "123456789012", passportNo: "", visaNo: "", visaType: "", ...over,
  });

  it("knows a month's first and last day, and refuses what is not a month", () => {
    expect(monthRange("2027-02")).toEqual({ from: "2027-02-01", to: "2027-02-28" });
    expect(monthRange("2028-02")?.to).toBe("2028-02-29");
    expect(monthRange("2027-12")?.to).toBe("2027-12-31");
    expect(monthRange("2027-13")).toBeNull();
    expect(monthRange("April")).toBeNull();
  });

  it("makes a file for each hundred bookings, and at least one", () => {
    expect(partCount(0)).toBe(1);
    expect(partCount(ROWS_PER_PART)).toBe(1);
    expect(partCount(ROWS_PER_PART + 1)).toBe(2);
    expect(policeFilename("Sea View & Spa", "2027-04", 2, 3)).toBe("police-register-Sea-View-Spa-2027-04-part-2-of-3.xlsx");
    expect(policeFilename("Sea View", "2027-04", 1, 1)).toBe("police-register-Sea-View-2027-04.xlsx");
  });

  it("makes one row of a booking, with its main guest, its rooms, and the other guests by name", () => {
    const guests = new Map([["g1", guest("g1", "Ravi")], ["g2", guest("g2", "Meena", { idType: "other", idTypeOther: "Voter ID" })]]);
    const [row] = policeRows(
      [{ id: "booking-abcdef12", guestName: "Ravi", guestPhone: "1", guestAddress: "", checkIn: "2027-04-01", checkOut: "2027-04-03", nights: [{ roomId: "r1" }, { roomId: "r2" }], guests: [{ guestId: "g2", main: false }, { guestId: "g1", main: true }] }],
      guests, (id) => (id === "r1" ? "101" : "102"),
    );
    expect(row).toMatchObject({ no: 1, booking: "ABCDEF12", rooms: "101, 102", nights: 2, name: "Ravi", idType: "Aadhaar", idNumber: "123456789012", others: "Meena" });
  });

  it("falls back to the booking's own details for a booking made before guests were kept", () => {
    const [row] = policeRows([{ id: "old-booking-0001", guestName: "Old Guest", guestPhone: "55", guestAddress: "Somewhere", checkIn: "2027-04-01", checkOut: "2027-04-02", nights: [{ roomId: "r1" }], guests: [] }], new Map(), () => "101", 7);
    expect(row).toMatchObject({ no: 7, name: "Old Guest", phone: "55", address: "Somewhere", idType: "", idNumber: "", guestId: null });
  });
});

const store = memoryPhotoStore();
let hotel: TestHotel;
let other: TestHotel;
let owner: Actor;
let roomId = "";
const run = <T>(actor: Actor, fn: (db: Parameters<Parameters<typeof withDb>[1]>[0]) => Promise<T>) => withDb({ userId: actor.userId, hotelId: actor.hotel!.id }, fn);
const picture = () => sharp({ create: { width: 900, height: 600, channels: 3, background: "#336699" } }).jpeg().toBuffer();
const scribble = () => sharp({ create: { width: 300, height: 120, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } }).composite([{ input: Buffer.from('<svg width="300" height="120"><path d="M10 100 L150 10 L290 100" stroke="black" stroke-width="6" fill="none"/></svg>') }]).png().toBuffer();

async function stayed(checkIn: string, checkOut: string, name: string, withExtras: boolean) {
  const guestId = randomUUID();
  const bookingId = randomUUID();
  await run(owner, async (db) => {
    await saveGuest(db, owner, { id: guestId, name, phone: "9000000000", address: "12 Beach Road", idType: "aadhaar", idNumber: "1234 5678 9012" });
    if (withExtras) await storeIdPhoto(db, owner, { id: randomUUID(), guestId, bytes: await picture() });
    await saveBooking(db, owner, {
      id: bookingId, status: "checked_out", guestName: name, guestPhone: "9000000000", guestAddress: "", checkIn, checkOut, guests: [{ guestId, main: true }],
      nights: buildNights({ room: { id: roomId, pricePaise: 200_000, gstRateBp: 500, deductions: [] }, settings: { gstRegistered: false, pricesIncludeGst: false }, checkIn, checkOut }),
    });
    if (withExtras) await storeSignature(db, owner, { id: randomUUID(), bookingId, bytes: await scribble(), consent: true, signedAt: new Date().toISOString() });
  });
  await inHotel(hotel).query("update bookings set status = 'checked_out', checked_out_at = $2 where id = $1", [bookingId, `${checkOut}T10:00:00Z`]);
  return bookingId;
}

beforeAll(async () => {
  setPhotoStore(store);
  const superUser = await createSuperUser();
  hotel = await createHotel(superUser, "Police Hotel");
  other = await createHotel(superUser, "Police Hotel Two");
  owner = await hotel.owner();
  const type = await createRoomType(owner, { name: "Double" });
  roomId = (await createRooms(owner, [{ number: "101", roomTypeId: type, pricePaise: 200_000, gstRateBp: 500 }]))[0]!;
});

describe("the monthly police register file", () => {
  it("has a row for each stayed booking of the month, with the ID number, a picture of the ID, and the signature", async () => {
    await stayed("2027-04-02", "2027-04-04", "Ravi Kumar", true);
    await stayed("2027-04-10", "2027-04-11", "Meena Rao", false); // no photo and no signature: the row is still there
    await stayed("2027-05-02", "2027-05-04", "Not In April", true);
    expect(await policeReportInfo(owner, "2027-04")).toEqual({ bookings: 2, parts: 1 });
    const file = await buildPoliceReport(owner, "2027-04", 1, new Date("2027-05-01T00:00:00Z"));
    expect(file.filename).toBe("police-register-Police-Hotel-2027-04.xlsx");
    expect(file.rows).toBe(2);

    const book = new ExcelJS.Workbook();
    await book.xlsx.load(file.bytes as unknown as ArrayBuffer);
    const sheet = book.getWorksheet("Police register")!;
    const headers = sheet.getRow(1).values as (string | undefined)[];
    const column = (header: string) => sheet.getColumn(headers.indexOf(header));
    const names = column("Guest name").values.slice(2);
    expect(names).toEqual(["Ravi Kumar", "Meena Rao"]);
    expect(column("ID number").values.slice(2)).toEqual(["123456789012", "123456789012"]);
    expect(column("Room").values.slice(2)).toEqual(["101", "101"]);
    expect(sheet.getImages()).toHaveLength(2); // Ravi's ID photo and signature
    expect(sheet.getCell("S3").value).toBe("Not signed"); // Meena has none
    expect(book.getWorksheet("About")).toBeTruthy();
    expect(JSON.stringify(sheet.getRow(2).values)).not.toContain("Not In April");
  });

  it("keeps its pictures small: 480 px, as JPEG", async () => {
    const file = await buildPoliceReport(owner, "2027-04", 1);
    const book = new ExcelJS.Workbook();
    await book.xlsx.load(file.bytes as unknown as ArrayBuffer);
    const media = (book.model as unknown as { media: { type: string; buffer: Buffer; extension: string }[] }).media.filter((m) => m.extension === "jpeg");
    expect(media.length).toBeGreaterThanOrEqual(1);
    for (const m of media) expect(Math.max((await sharp(m.buffer).metadata()).width!, 0)).toBeLessThanOrEqual(480);
  });

  it("needs the permission to view IDs, a real month, and a part that exists, and is written to the audit log", async () => {
    const cannot = { ...owner, permissions: new Set([...owner.permissions].filter((p) => p !== "guest.view_id")) } as Actor;
    await expect(buildPoliceReport(cannot, "2027-04")).rejects.toThrow("permission");
    await expect(policeReportInfo(owner, "April")).rejects.toThrow("Choose a month");
    await expect(buildPoliceReport(owner, "2027-04", 2)).rejects.toThrow("1 file");
    const log = await admin.query("select after from audit_log where hotel_id = $1 and action = 'report.police_export' order by created_at desc limit 1", [hotel.id]);
    expect(log.rows[0].after).toMatchObject({ month: "2027-04", part: 1, rows: 2 });
  });

  it("never holds another hotel's guests", async () => {
    const stranger = await other.owner();
    expect(await policeReportInfo(stranger, "2027-04")).toEqual({ bookings: 0, parts: 1 });
    const file = await buildPoliceReport(stranger, "2027-04");
    expect(file.rows).toBe(0);
  });

  it("reads guests, photos and signatures with the same number of queries for 2 bookings as for 12", async () => {
    const few = await countQueries(() => buildPoliceReport(owner, "2027-04"));
    for (let i = 0; i < 10; i++) await stayed(`2027-04-${String(12 + i).padStart(2, "0")}`, `2027-04-${String(13 + i).padStart(2, "0")}`, `Guest ${i}`, false);
    const many = await countQueries(() => buildPoliceReport(owner, "2027-04"));
    expect(many.queries).toBe(few.queries);
  });
});
