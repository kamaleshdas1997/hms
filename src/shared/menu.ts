import { canEditManagerPermissions, type HotelRole, type Permission } from "./permissions";

export interface MenuItem {
  href: string;
  label: string;
}

export interface MenuFor {
  isSuperUser: boolean;
  /** The role in the selected hotel, or null. */
  role: HotelRole | null;
  permissions: ReadonlySet<Permission>;
}

/**
 * What the main menu offers. This only hides links: every page and action checks
 * permission again on the server. Add new areas here, each with the permission it needs.
 */
export function menuItems({ isSuperUser, role, permissions }: MenuFor): MenuItem[] {
  const platform: MenuItem[] = isSuperUser
    ? [
        { href: "/admin/hotels", label: "Hotels" },
        { href: "/admin/hotels/new", label: "Add a hotel" },
        { href: "/admin/permissions", label: "Default permissions" },
        { href: "/admin/gst", label: "GST brackets" },
        { href: "/admin/plans", label: "Plans and invoices" },
      ]
    : [];
  // A super user has a hotel role only while a hotel is open for support.
  if (isSuperUser && role === null) return platform;
  const hotel: (MenuItem & { show: boolean })[] = [
    { href: "/hotel", label: "Home", show: true },
    { href: "/desk", label: "Front desk", show: role !== null },
    { href: "/hotel/settings", label: "Hotel details", show: permissions.has("hotel.edit") },
    { href: "/hotel/rooms", label: "Rooms", show: role !== null },
    { href: "/hotel/room-types", label: "Room types", show: permissions.has("room.edit") },
    { href: "/hotel/devices", label: "Devices", show: role !== null },
    { href: "/hotel/review", label: "Held changes", show: canEditManagerPermissions(role) },
    { href: "/hotel/history", label: "History of changes", show: permissions.has("report.view") },
    { href: "/hotel/plan", label: "Plan and use", show: permissions.has("report.view") },
    { href: "/hotel/managers", label: "Managers", show: permissions.has("staff.manage") },
    {
      href: "/hotel/permissions",
      label: "Manager permissions",
      show: canEditManagerPermissions(role),
    },
  ];
  return [
    ...platform,
    ...hotel.filter((item) => item.show).map(({ href, label }) => ({ href, label })),
  ];
}
