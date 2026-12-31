import { describe, expect, it } from "vitest";
import { menuItems } from "@/shared/menu";
import { PERMISSIONS, type Permission } from "@/shared/permissions";

const labels = (...args: Parameters<typeof menuItems>) => menuItems(...args).map((i) => i.label);
const all = new Set<Permission>(PERMISSIONS.map((p) => p.code));
// What a new hotel gives its managers (see the foundation migration).
const OFF_BY_DEFAULT = ["payment.refund", "bill.credit_note", "room.edit", "hotel.edit", "staff.manage", "report.view"];
const DEFAULT_MANAGER_PERMISSIONS = PERMISSIONS.map((p) => p.code).filter((c) => !OFF_BY_DEFAULT.includes(c));

describe("main menu", () => {
  it("shows a super user only the platform pages", () => {
    expect(labels({ isSuperUser: true, role: null, permissions: new Set() })).toEqual([
      "Hotels",
      "Add a hotel",
      "App details",
      "Default permissions",
      "Plans and invoices",
    ]);
  });

  it("shows a super user the hotel's pages too while a hotel is open for support", () => {
    expect(labels({ isSuperUser: true, role: "owner", permissions: all })).toEqual([
      "Hotels",
      "Add a hotel",
      "App details",
      "Default permissions",
      "Plans and invoices",
      "Home",
      "Today",
      "Bookings",
      "New booking",
      "Calendar",
      "Room status",
      "Reports",
      "Police report",
      "Rooms",
      "Hotel details",
      "History of changes",
      "Plan and use",
      "Managers",
      "Manager permissions",
    ]);
  });

  it("shows an owner everything", () => {
    expect(labels({ isSuperUser: false, role: "owner", permissions: all })).toEqual([
      "Home",
      "Today",
      "Bookings",
      "New booking",
      "Calendar",
      "Room status",
      "Reports",
      "Police report",
      "Rooms",
      "Hotel details",
      "History of changes",
      "Plan and use",
      "Managers",
      "Manager permissions",
    ]);
  });

  it("hides what a manager has no permission for", () => {
    expect(
      labels({ isSuperUser: false, role: "manager", permissions: new Set(DEFAULT_MANAGER_PERMISSIONS) }),
    ).toEqual(["Home", "Today", "Bookings", "New booking", "Calendar", "Room status", "Reports", "Police report", "Rooms"]);
  });

  it("shows Managers to a manager who is given that permission, but never the permissions page", () => {
    const given = new Set<Permission>([...DEFAULT_MANAGER_PERMISSIONS, "staff.manage"]);
    expect(labels({ isSuperUser: false, role: "manager", permissions: given })).toEqual([
      "Home",
      "Today",
      "Bookings",
      "New booking",
      "Calendar",
      "Room status",
      "Reports",
      "Police report",
      "Rooms",
      "Managers",
    ]);
  });

  it("shows someone without a hotel only Home, which explains why", () => {
    expect(labels({ isSuperUser: false, role: null, permissions: new Set() })).toEqual(["Home"]);
  });
});
