import { describe, expect, it } from "vitest";
import { buildSnapshot } from "@/server/snapshot";
import { createHotel, createSuperUser } from "./helpers";

describe("the snapshot a device downloads", () => {
  it("holds the selected hotel's data and what the person may do", async () => {
    const superUser = await createSuperUser();
    const hotel = await createHotel(superUser, "Snapshot Hotel");
    const owner = await hotel.owner();
    const snap = await buildSnapshot(owner);
    expect(snap.hotel).toMatchObject({ id: hotel.id, name: "Snapshot Hotel", timeZone: "Asia/Kolkata" });
    expect(snap.user).toMatchObject({ id: owner.userId, role: "owner" });
    expect(snap.permissions).toContain("staff.manage");
    expect(snap.settings.map((x) => x.key)).toEqual(["timeZone", "profile", "gstRule", "billSeries", "plan", "photoRetention"]);
    expect(snap.settings[1]!.value).toMatchObject({ name: "Snapshot Hotel", currency: "INR", checkInTime: "14:00", gstRegistered: false });
    // The plan end date and grace days travel to the device, so that read-only mode can start offline. A plan with no end has none.
    expect(snap.settings[4]!.value).toEqual({ endsOn: null, graceDays: 7 });
    // Devices keep the GST brackets with their start dates.
    expect(snap.gstBrackets.map((b) => b.name)).toEqual(["0%", "5%", "18%"]);
    expect(snap.gstBrackets[1]).toMatchObject({ rates: [{ rateBp: 500, effectiveFrom: "2017-07-01" }] });
    const manager = await buildSnapshot(await hotel.manager());
    expect(manager.user.role).toBe("manager");
    expect(manager.permissions).not.toContain("report.view");
  });

  it("is refused without a hotel", async () => {
    await expect(buildSnapshot(await createSuperUser())).rejects.toThrow("Choose a hotel");
  });
});
