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
    expect(snap.settings).toEqual([{ key: "timeZone", value: "Asia/Kolkata" }]);
    const manager = await buildSnapshot(await hotel.manager());
    expect(manager.user.role).toBe("manager");
    expect(manager.permissions).not.toContain("report.view");
  });

  it("is refused without a hotel", async () => {
    await expect(buildSnapshot(await createSuperUser())).rejects.toThrow("Choose a hotel");
  });
});
