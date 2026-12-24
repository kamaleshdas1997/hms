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
  if (isSuperUser) {
    return [
      { href: "/admin/hotels", label: "Hotels" },
      { href: "/admin/hotels/new", label: "Add a hotel" },
    ];
  }
  const items: (MenuItem & { show: boolean })[] = [
    { href: "/hotel", label: "Home", show: true },
    { href: "/hotel/managers", label: "Managers", show: permissions.has("staff.manage") },
    {
      href: "/hotel/permissions",
      label: "Manager permissions",
      show: canEditManagerPermissions(role),
    },
  ];
  return items.filter((item) => item.show).map(({ href, label }) => ({ href, label }));
}
