import { beforeAll, describe, expect, it } from "vitest";
import { scopeOf, type Actor } from "@/server/auth";
import { getDataVersion } from "@/server/data-version";
import { sql } from "drizzle-orm";
import { withDb, countQueries } from "@/server/db";
import { hotelDataVersions } from "@/server/schema";
import { updateProfile, getProfile } from "@/server/hotel-profile";
import { setManagerPermissions } from "@/server/manager-permissions";
import { createRoomType, createRooms, listRooms, updateRoom } from "@/server/rooms";
import { createHotel, createSuperUser, type TestHotel, inHotel } from "./helpers";

// The data version is what lets a device skip downloading its snapshot when nothing changed. It must go up for every change a
// device keeps a copy of, and only for the hotel where it happened.

let superUser: Actor;
let hotelA: TestHotel;
let hotelB: TestHotel;
let a: Actor;
let b: Actor;
let type = "";
let serial = 0;
const room = () => ({ number: `V${++serial}`, roomTypeId: type, pricePaise: 200_000, gstRateBp: 500 });

beforeAll(async () => {
  superUser = await createSuperUser();
  hotelA = await createHotel(superUser, "Version Hotel A");
  hotelB = await createHotel(superUser, "Version Hotel B");
  a = await hotelA.owner();
  b = await hotelB.owner();
  type = await createRoomType(a, { name: "Standard" });
});

describe("the hotel's data version", () => {
  it("goes up when a room type, a room, the profile or the manager permissions change", async () => {
    let seen = await getDataVersion(a);
    const rise = async (what: string, change: () => Promise<unknown>) => {
      await change();
      const now = await getDataVersion(a);
      expect(now, what).toBeGreaterThan(seen);
      seen = now;
    };
    await rise("a room type", () => createRoomType(a, { name: "Suite" }));
    await rise("a room", () => createRooms(a, [room()]));
    const [first] = await listRooms(a);
    await rise("a room's price", () => updateRoom(a, first!.id, { pricePaise: 250_000 }));
    const profile = await getProfile(a);
    // The profile reads an empty field as null; the form sends it as empty, which the rules turn into nothing.
    const asTyped = Object.fromEntries(Object.entries(profile).map(([k, v]) => [k, v ?? undefined]));
    await rise("the hotel's details", () => updateProfile(a, { ...asTyped, address: "A new address" }));
    await rise("the manager permissions", () => setManagerPermissions(a, ["booking.edit"]));
  });

  it("goes up once for a batch, not once per row", async () => {
    const before = await getDataVersion(a);
    await createRooms(a, Array.from({ length: 12 }, room));
    expect(await getDataVersion(a)).toBeLessThanOrEqual(before + 2); // the rooms, and the audit-free housekeeping around them
  });

  it("goes up when a row is deleted", async () => {
    const before = await getDataVersion(a);
    await inHotel(hotelA).query("delete from room_deductions where hotel_id = $1", [hotelA.id]);
    await withDb({ userId: a.userId, hotelId: hotelA.id }, (db) => db.execute(sql`select 1`));
    // Nothing to delete is a statement that touched no rows, so the number stays; deleting a real row is checked next.
    expect(await getDataVersion(a)).toBeGreaterThanOrEqual(before);
    const [added] = await createRooms(a, [room()]);
    const mid = await getDataVersion(a);
    await inHotel(hotelA).query("delete from rooms where id = $1", [added]);
    expect(await getDataVersion(a)).toBeGreaterThan(mid);
  });

  it("is only the hotel's own, and the app can read it but not write it", async () => {
    const otherBefore = await getDataVersion(b);
    await createRooms(a, [room()]);
    expect(await getDataVersion(b)).toBe(otherBefore);
    await expect(
      withDb(scopeOf(a), (db) => db.execute(sql`update hms.hotel_data_versions set version = 0 where hotel_id = ${hotelA.id}::uuid`)),
    ).rejects.toThrow();
    // Hotel B's owner cannot see hotel A's number at all.
    const seen = await withDb(scopeOf(b), (db) => db.select().from(hotelDataVersions));
    expect(seen.every((row) => row.hotelId === hotelB.id)).toBe(true);
  });

  it("is one query to ask for", async () => {
    const { queries } = await countQueries(() => getDataVersion(a));
    expect(queries).toBeLessThanOrEqual(4); // begin, who and where, the read, commit
  });
});
