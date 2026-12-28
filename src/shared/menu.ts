import { canEditManagerPermissions, type HotelRole, type Permission } from "./permissions";

export interface MenuItem {
  href: string;
  label: string;
  /** The heading it is listed under in the side menu. Items of one group follow each other. */
  group: string;
  /** Also shown in the bar at the bottom of a phone screen. */
  quick?: boolean;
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
        { href: "/admin/hotels", label: "Hotels", group: "Platform", quick: true },
        { href: "/admin/hotels/new", label: "Add a hotel", group: "Platform" },
        { href: "/admin/permissions", label: "Default permissions", group: "Platform" },
        { href: "/admin/gst", label: "GST brackets", group: "Platform" },
        { href: "/admin/plans", label: "Plans and invoices", group: "Platform", quick: true },
      ]
    : [];
  // A super user has a hotel role only while a hotel is open for support.
  if (isSuperUser && role === null) return platform;
  const hotel: (MenuItem & { show: boolean })[] = [
    { href: "/hotel", label: "Home", group: "Front desk", quick: true, show: true },
    { href: "/desk", label: "Front desk", group: "Front desk", quick: true, show: role !== null },
    { href: "/hotel/settings", label: "Hotel details", group: "Hotel setup", show: permissions.has("hotel.edit") },
    { href: "/hotel/rooms", label: "Rooms", group: "Hotel setup", quick: true, show: role !== null },
    { href: "/hotel/room-types", label: "Room types", group: "Hotel setup", show: permissions.has("room.edit") },
    { href: "/hotel/devices", label: "Devices", group: "Hotel setup", show: role !== null },
    { href: "/hotel/review", label: "Held changes", group: "Records", show: canEditManagerPermissions(role) },
    { href: "/hotel/history", label: "History of changes", group: "Records", show: permissions.has("report.view") },
    { href: "/hotel/plan", label: "Plan and use", group: "Records", show: permissions.has("report.view") },
    { href: "/hotel/managers", label: "Managers", group: "People", show: permissions.has("staff.manage") },
    {
      href: "/hotel/permissions",
      label: "Manager permissions",
      group: "People",
      show: canEditManagerPermissions(role),
    },
  ];
  return [
    ...platform,
    ...hotel.filter((item) => item.show).map(({ href, label, group, quick }) => ({ href, label, group, quick })),
  ];
}
