import { SHOW_OFFLINE } from "./features";
import { canEditManagerPermissions, type HotelRole, type Permission } from "./permissions";

export interface MenuItem {
  href: string;
  label: string;
  /** The category it is listed under in the side menu. Items of one category follow each other. */
  group: string;
  /** The name of its icon, drawn in src/components/sidebar.tsx. */
  icon: string;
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
        { href: "/admin/hotels", label: "Hotels", group: "Platform", icon: "hotel", quick: true },
        { href: "/admin/hotels/new", label: "Add a hotel", group: "Platform", icon: "plus" },
        { href: "/admin/app", label: "App details", group: "Platform", icon: "hotel" },
        { href: "/admin/permissions", label: "Default permissions", group: "Platform", icon: "shield" },
        { href: "/admin/plans", label: "Plans and invoices", group: "Platform", icon: "card", quick: true },
      ]
    : [];
  // A super user has a hotel role only while a hotel is open for support.
  if (isSuperUser && role === null) return platform;
  const inHotel = role !== null;
  const hotel: (MenuItem & { show: boolean })[] = [
    { href: "/hotel", label: "Home", group: "Overview", icon: "home", quick: true, show: true },
    // The front desk is one page with several views, chosen by the part of the address after the #.
    { href: "/desk#today", label: "Today", group: "Front desk", icon: "today", quick: true, show: inHotel },
    { href: "/desk#bookings", label: "Bookings", group: "Front desk", icon: "bookings", quick: true, show: inHotel },
    { href: "/desk#booking/new", label: "New booking", group: "Front desk", icon: "plus", show: permissions.has("booking.edit") },
    { href: "/desk#calendar", label: "Calendar", group: "Front desk", icon: "calendar", quick: true, show: inHotel },
    { href: "/desk#rooms", label: "Room status", group: "Front desk", icon: "bed", show: inHotel },
    { href: "/desk#reports", label: "Reports", group: "Money", icon: "chart", show: inHotel },
    { href: "/hotel/police-report", label: "Police report", group: "Money", icon: "file", show: permissions.has("guest.view_id") },
    { href: "/hotel/rooms", label: "Rooms", group: "Hotel setup", icon: "door", show: inHotel },
    { href: "/hotel/settings", label: "Hotel details", group: "Hotel setup", icon: "settings", show: permissions.has("hotel.edit") },
    { href: "/hotel/devices", label: "Devices", group: "Hotel setup", icon: "device", show: inHotel && SHOW_OFFLINE },
    { href: "/hotel/review", label: "Held changes", group: "Records", icon: "inbox", show: canEditManagerPermissions(role) && SHOW_OFFLINE },
    { href: "/hotel/history", label: "History of changes", group: "Records", icon: "history", show: permissions.has("report.view") },
    { href: "/hotel/plan", label: "Plan and use", group: "Records", icon: "card", show: permissions.has("report.view") },
    { href: "/hotel/managers", label: "Managers", group: "People", icon: "users", show: permissions.has("staff.manage") },
    { href: "/hotel/permissions", label: "Manager permissions", group: "People", icon: "shield", show: canEditManagerPermissions(role) },
  ];
  return [
    ...platform,
    ...hotel.filter((item) => item.show).map(({ href, label, group, icon, quick }) => ({ href, label, group, icon, quick })),
  ];
}
