import { beforeAll, describe, expect, it } from "vitest";
import type { Actor } from "@/server/auth";
import { getProfile, updateProfile } from "@/server/hotel-profile";
import { listHotelDetails, updateHotelDetails } from "@/server/hotels";
import { setManagerPermissions } from "@/server/manager-permissions";
import { sql } from "drizzle-orm";
import { withDb } from "@/server/db";
import { admin, createHotel, createSuperUser, type TestHotel } from "./helpers";

const valid = {
  name: "Palm Residency", address: "12 Beach Road", state: "Goa", gstRegistered: true, gstin: "30ABCDE1234F1Z5",
  website: "https://palm.example.com", contactEmail: "front@palm.example.com", currency: "INR", timeZone: "Asia/Kolkata",
  checkInTime: "13:00", checkOutTime: "10:30", pricesIncludeGst: false,
};
let superUser: Actor;
let hotel: TestHotel;
beforeAll(async () => {
  superUser = await createSuperUser();
  hotel = await createHotel(superUser, "Profile Hotel");
});

describe("hotel details", () => {
  it("starts with INR, IST, and not GST registered", async () => {
    expect(await getProfile(await hotel.owner())).toMatchObject({
      currency: "INR", timeZone: "Asia/Kolkata", gstRegistered: false, pricesIncludeGst: false, gstin: null,
      checkInTime: "14:00", checkOutTime: "11:00",
    });
  });

  it("lets the owner edit every detail, and logs what changed", async () => {
    const owner = await hotel.owner();
    await updateProfile(owner, valid);
    expect(await getProfile(await hotel.owner())).toMatchObject(valid);
    await updateProfile(owner, { ...valid, address: "New address" });
    const audit = await admin.query("select before, after from audit_log where action = 'hotel.updated' and hotel_id = $1 order by created_at desc limit 1", [hotel.id]);
    expect(audit.rows[0]).toMatchObject({ before: { address: "12 Beach Road" }, after: { address: "New address" } });
    await updateProfile(owner, { ...valid, address: "New address" }); // nothing changed: nothing logged
    expect((await admin.query("select 1 from audit_log where action = 'hotel.updated' and hotel_id = $1", [hotel.id])).rowCount).toBe(2);
  });

  it("checks the GSTIN format, and needs one only when GST registered", async () => {
    const owner = await hotel.owner();
    await expect(updateProfile(owner, { ...valid, gstin: "NOT-A-GSTIN" })).rejects.toThrow("not a valid GSTIN");
    await expect(updateProfile(owner, { ...valid, gstin: "" })).rejects.toThrow("because the hotel is GST registered");
    await updateProfile(owner, { ...valid, gstRegistered: false, gstin: "" });
    expect(await getProfile(owner)).toMatchObject({ gstRegistered: false, gstin: null });
    await updateProfile(owner, { ...valid, gstin: "30abcde1234f1z5" }); // letters are made capitals
    expect((await getProfile(owner)).gstin).toBe("30ABCDE1234F1Z5");
  });

  it("checks the other fields", async () => {
    const owner = await hotel.owner();
    for (const [bad, message] of [
      [{ name: "  " }, "hotel name"], [{ state: "Atlantis" }, "state"], [{ website: "palm.example.com" }, "web address"],
      [{ contactEmail: "nope" }, "email"], [{ currency: "rupees" }, "currency"], [{ timeZone: "Mars/Base" }, "time zone"],
      [{ checkInTime: "25:00" }, "check-in"], [{ checkOutTime: "9am" }, "checkout"],
    ] as const) {
      await expect(updateProfile(owner, { ...valid, ...bad })).rejects.toThrow(message);
    }
  });

  it("is for those with the hotel details permission, and the database repeats it", async () => {
    const owner = await hotel.owner();
    await expect(updateProfile(await hotel.manager(), valid)).rejects.toThrow("permission");
    await setManagerPermissions(owner, ["hotel.edit", "booking.edit"]);
    const manager = await hotel.manager();
    await updateProfile(manager, { ...valid, address: "By the manager" });
    expect((await getProfile(manager)).address).toBe("By the manager");
    await setManagerPermissions(owner, ["booking.edit"]);
    await expect(updateProfile(await hotel.manager(), valid)).rejects.toThrow("permission");
    // Straight to the database as a manager without it: no row changes.
    const changed = await withDb({ userId: manager.userId, hotelId: hotel.id }, async (db) => (await db.execute(sql`update hms.hotels set address = 'x'`)).rowCount);
    expect(changed).toBe(0);
  });

  it("never lets an owner or manager change the status or another hotel", async () => {
    const owner = await hotel.owner();
    const other = await createHotel(superUser, "Other Profile Hotel");
    await expect(withDb({ userId: owner.userId, hotelId: hotel.id }, (db) => db.execute(sql`update hms.hotels set status = 'suspended'`))).rejects.toThrow(/Only the super user|permission denied/);
    const touched = await withDb({ userId: owner.userId, hotelId: hotel.id }, async (db) => (await db.execute(sql`update hms.hotels set address = 'hack' where id = ${other.id}::uuid`)).rowCount);
    expect(touched).toBe(0);
    expect((await getProfile(await other.owner())).address).toBeNull();
  });
});

describe("the app owner changing a hotel's details", () => {
  it("can read and change them, with the same checks as the owner, and it is logged", async () => {
    const details = await listHotelDetails(superUser, [hotel.id]);
    expect(details.get(hotel.id)).toMatchObject({ name: expect.any(String), currency: "INR" });
    await updateHotelDetails(superUser, hotel.id, { ...valid, name: "Profile Hotel (renamed)", address: "From the app owner" });
    expect(await getProfile(await hotel.owner())).toMatchObject({ name: "Profile Hotel (renamed)", address: "From the app owner" });
    await expect(updateHotelDetails(superUser, hotel.id, { ...valid, gstin: "23CKXPDD4377E12" })).rejects.toThrow("not a valid GSTIN");
    const audit = await admin.query("select after from audit_log where action = 'hotel.updated' and hotel_id = $1 and actor_user_id = $2 order by created_at desc limit 1", [hotel.id, superUser.userId]);
    expect(audit.rows[0]).toMatchObject({ after: { name: "Profile Hotel (renamed)" } });
  });

  it("is only for the app owner", async () => {
    await expect(updateHotelDetails(await hotel.owner(), hotel.id, valid)).rejects.toThrow();
    await expect(listHotelDetails(await hotel.owner(), [hotel.id])).rejects.toThrow();
  });
});
