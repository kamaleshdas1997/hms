import { randomUUID } from "node:crypto";
import sharp from "sharp";
import { beforeAll, describe, expect, it } from "vitest";
import type { Actor } from "@/server/auth";
import { listBookings, saveBooking } from "@/server/bookings";
import { countQueries, withDb } from "@/server/db";
import { bookingSignatures } from "@/server/schema";
import { memoryPhotoStore, setPhotoStore } from "@/server/photo-store";
import { createRoomType, createRooms } from "@/server/rooms";
import { cleanSignature, readSignatures, storeSignature } from "@/server/signatures";
import { buildNights, type BookingData } from "@/shared/bookings";
import { createHotel, createSuperUser, type TestHotel, inHotel } from "./helpers";

const store = memoryPhotoStore();
let hotel: TestHotel;
let other: TestHotel;
let owner: Actor;
let roomId = "";

const run = <T>(actor: Actor, fn: (db: Parameters<Parameters<typeof withDb>[1]>[0]) => Promise<T>) => withDb({ userId: actor.userId, hotelId: actor.hotel!.id }, fn);
const stay = (checkIn = "2027-04-01", checkOut = "2027-04-03"): BookingData => ({
  id: randomUUID(), status: "booked", guestName: "Main", guestPhone: "1", guestAddress: "", checkIn, checkOut,
  nights: buildNights({ room: { id: roomId, pricePaise: 200_000, gstRateBp: 500, deductions: [] }, settings: { gstRegistered: false, pricesIncludeGst: false }, checkIn, checkOut }),
});
/** A signature as the pad makes it: black lines on a clear background. */
const scribble = (width = 1200, height = 480) =>
  sharp({ create: { width, height, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } })
    .composite([{ input: Buffer.from(`<svg width="${width}" height="${height}"><path d="M40 300 C200 40 400 500 800 200" stroke="black" stroke-width="8" fill="none"/></svg>`) }])
    .png().toBuffer();
const withoutPermission = (actor: Actor, code: string) => ({ ...actor, permissions: new Set([...actor.permissions].filter((p) => p !== code)) }) as Actor;

beforeAll(async () => {
  setPhotoStore(store);
  const superUser = await createSuperUser();
  hotel = await createHotel(superUser, "Signature Hotel");
  other = await createHotel(superUser, "Signature Hotel Two");
  owner = await hotel.owner();
  const type = await createRoomType(owner, { name: "Double" });
  roomId = (await createRooms(owner, [{ number: "101", roomTypeId: type, pricePaise: 200_000, gstRateBp: 500 }]))[0]!;
});

describe("a booking's signature, as the list of bookings tells it", () => {
  it("is flagged on the booking that has one and on no other, and costs no extra query per booking", async () => {
    const signed = stay("2028-05-01", "2028-05-03");
    const plain = stay("2028-06-01", "2028-06-03");
    await run(owner, (db) => saveBooking(db, owner, signed));
    await run(owner, (db) => saveBooking(db, owner, plain));
    await run(owner, async (db) => storeSignature(db, owner, { id: randomUUID(), bookingId: signed.id, bytes: await scribble(), consent: true, signedAt: new Date().toISOString() }));
    const list = await listBookings(owner);
    expect(list.find((b) => b.id === signed.id)?.signed).toBe(true);
    expect(list.find((b) => b.id === plain.id)?.signed).toBeUndefined();
    const few = await countQueries(() => listBookings(owner, { from: "2028-05-01", to: "2028-05-05" }));
    const many = await countQueries(() => listBookings(owner));
    expect(many.queries).toBe(few.queries);
  });
});

describe("a booking's signature", () => {
  it("is scaled down to a small PNG and refuses what is not a picture", async () => {
    const clean = await cleanSignature(await scribble());
    const meta = await sharp(clean).metadata();
    expect(meta.format).toBe("png");
    expect(Math.max(meta.width!, meta.height!)).toBeLessThanOrEqual(600);
    expect(clean.length).toBeLessThan(60 * 1024);
    await expect(cleanSignature(Buffer.from("not a picture"))).rejects.toThrow("not a picture");
    await expect(cleanSignature(new Uint8Array())).rejects.toThrow("empty");
  });

  it("is stored encrypted and private, once however many times it is sent, and read back for the report", async () => {
    const booking = stay();
    await run(owner, (db) => saveBooking(db, owner, booking));
    const id = randomUUID();
    const bytes = await scribble();
    const input = { id, bookingId: booking.id, bytes, consent: true, signedAt: new Date().toISOString() };
    await run(owner, (db) => storeSignature(db, owner, input));
    await run(owner, (db) => storeSignature(db, owner, input)); // sent twice
    const rows = (await inHotel(hotel).query("select storage_path, mime, bytes from booking_signatures where booking_id = $1", [booking.id])).rows;
    expect(rows).toHaveLength(1);
    expect(rows[0].storage_path).toMatch(new RegExp(`^${hotel.id}/sig-[0-9a-f]{48}$`));
    expect(Buffer.from(store.files.get(rows[0].storage_path)!).subarray(1, 4).toString()).not.toBe("PNG"); // ciphertext, not a PNG
    const back = await run(owner, (db) => readSignatures(db, [booking.id, randomUUID()]));
    expect(back.size).toBe(1);
    expect((await sharp(back.get(booking.id)!).metadata()).format).toBe("png");
  });

  it("needs the guest's agreement and the permission to edit bookings, and a booking of the same hotel", async () => {
    const booking = stay("2027-05-01", "2027-05-03");
    await run(owner, (db) => saveBooking(db, owner, booking));
    const base = { id: randomUUID(), bookingId: booking.id, bytes: await scribble(), signedAt: new Date().toISOString() };
    await expect(run(owner, (db) => storeSignature(db, owner, { ...base, consent: false }))).rejects.toThrow("agree");
    const cannot = withoutPermission(owner, "booking.edit");
    await expect(run(cannot, (db) => storeSignature(db, cannot, { ...base, consent: true }))).rejects.toThrow("permission");
    await expect(run(owner, (db) => storeSignature(db, owner, { ...base, bookingId: randomUUID(), consent: true }))).rejects.toThrow("not in this hotel");
  });

  it("is never read across hotels", async () => {
    const scribbled = await scribble();
    const booking = stay("2027-06-01", "2027-06-03");
    await run(owner, (db) => saveBooking(db, owner, booking));
    await run(owner, (db) => storeSignature(db, owner, { id: randomUUID(), bookingId: booking.id, bytes: scribbled, consent: true, signedAt: new Date().toISOString() }));
    const stranger = await other.owner();
    const seen = await withDb({ userId: stranger.userId, hotelId: other.id }, (db) => db.select().from(bookingSignatures));
    expect(seen.every((row) => row.hotelId === other.id)).toBe(true);
    expect(await run(stranger, (db) => readSignatures(db, [booking.id]))).toEqual(new Map());
  });
});
