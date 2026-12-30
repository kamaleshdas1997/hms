/**
 * The fixed permission catalog, in the words people see.
 * The database keeps the same codes in the `permissions` table.
 */
export const PERMISSIONS = [
  { code: "booking.edit", area: "Bookings", can: "create and edit bookings" },
  { code: "booking.cancel", area: "Bookings", can: "cancel a booking or mark a no-show" },
  { code: "guest.edit", area: "Guests", can: "add guests and upload ID photos" },
  { code: "guest.view_id", area: "Guests", can: "view saved ID photos and ID numbers, and make the police report" },
  { code: "payment.record", area: "Payments", can: "record payments and balances" },
  {
    code: "payment.refund",
    area: "Payments",
    can: "refund money",
    warning: "Managers will be able to give money back to guests without asking you.",
  },
  { code: "bill.create", area: "Billing", can: "create GST bills" },
  { code: "bill.remove_gst", area: "Billing", can: "remove GST from a bill" },
  {
    code: "bill.credit_note",
    area: "Billing",
    can: "cancel a bill with a credit note",
    warning: "Managers will be able to cancel bills that were already issued.",
  },
  { code: "room.status", area: "Rooms", can: "mark a room clean, dirty or under repair" },
  {
    code: "room.edit",
    area: "Rooms",
    can: "change rooms, prices and GST rates",
    warning: "Managers will be able to change what guests are charged.",
  },
  { code: "hotel.edit", area: "Hotel", can: "edit hotel details" },
  {
    code: "staff.manage",
    area: "Staff",
    can: "add or remove managers",
    warning: "Managers will be able to give other people access to this hotel.",
  },
  { code: "report.view", area: "Reports", can: "see revenue and income reports", ownerOnly: true },
] as const satisfies readonly PermissionInfo[];

interface PermissionInfo {
  code: string;
  area: string;
  /** Completes the sentence "Manager can …". */
  can: string;
  /** Set on risky permissions. Shown before the owner saves. */
  warning?: string;
  /** Can never be given to a manager. The database refuses it too. */
  ownerOnly?: boolean;
}

export type Permission = (typeof PERMISSIONS)[number]["code"];
export type HotelRole = "owner" | "manager";

export const MANAGER_PERMISSIONS: readonly (PermissionInfo & { code: Permission })[] =
  PERMISSIONS.filter((p) => !("ownerOnly" in p));

export function isManagerPermission(code: string): code is Permission {
  return MANAGER_PERMISSIONS.some((p) => p.code === code);
}

/** Who may change what managers can do. The database policies repeat this rule. */
export function canEditManagerPermissions(role: HotelRole | null): boolean {
  return role === "owner";
}
