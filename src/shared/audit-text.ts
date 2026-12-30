/** One line of the audit log, as the database holds it. */
export interface AuditView {
  id: string;
  at: string;
  action: string;
  entityType: string;
  entityId: string | null;
  actorName: string;
  actorId: string | null;
  before: Record<string, unknown> | null;
  after: Record<string, unknown> | null;
  /** True when the app owner's support staff made the change while the hotel was open for support. */
  support: boolean;
}

const LABELS: Record<string, string> = {
  "login.succeeded": "logged in", "login.failed": "failed to log in", logout: "logged out",
  "password.changed": "changed their password", "password.reset": "reset a password",
  "manager.added": "added a manager", "manager.removed": "removed a manager", "manager.restored": "brought a manager back",
  "defaults.changed": "changed the default permissions", "hotel.updated": "changed the hotel's details", "hotel.onboarded": "set up the hotel",
  "device.registered": "registered a device", "device.removed": "removed a device",
  "booking.create": "made a booking", "booking.update": "changed a booking",
  "guest.create": "added a guest", "guest.update": "changed a guest", "id_photo.add": "added an ID photo", "id_photo.view": "looked at an ID photo",
  "payment.overpaid": "recorded a payment that is more than what is due",
  "room.updated": "changed a room", "rooms.added": "added rooms", "room.added": "added a room", "room.status": "changed a room's status",
  "room.deduction_added": "added a deduction to a room", "room.deduction_removed": "removed a deduction from a room", "room.deductions_copied": "copied deductions to other rooms",
  "room_type.added": "added a room type", "room_type.updated": "changed a room type",
  "bill.create": "prepared a bill", "bill.void": "cancelled a draft bill", "bill.issue": "issued a bill", "bill.gst_removed": "took GST off a bill", "bill.gst_restored": "put GST back on a bill",
  "bill.credit_note": "issued a credit note", "bill.cancelled": "cancelled a bill with credit notes", "bill.gst_differs": "issued a bill whose GST differs from the server's working", "bill.clock_warning": "issued a bill from a device with a clock that looked wrong",
  "report.view": "looked at a report", "guest.id_number_viewed": "looked at a guest's ID number", "guest.id_number_erase": "erased a guest's ID number after the retention period", "signature.add": "saved a guest's signature", "storage.provider_set": "chose where the hotel keeps ID photos", "storage.connected": "connected Google Drive for ID photos", "storage.disconnected": "disconnected Google Drive", "signature.erase": "erased a signature after the retention period", "report.view_basic": "looked at the occupancy report", "report.export": "exported a report",
  "expense.added": "added an expense", "expense.corrected": "corrected an expense", "expense.hidden": "hid an expense", "expense.restored": "brought back an expense",
  "expense_category.added": "added an expense category", "expense_category.changed": "changed an expense category",
  "subscription.changed": "changed the hotel's plan", "invoice.created": "made an invoice", "invoice.paid": "marked an invoice paid", "invoice.voided": "cancelled an invoice",
  "support.started": "opened the hotel for support", "support.ended": "ended support access", "sync.conflict": "had two changes meet on the same booking",
};

const FIELD_LABELS: Record<string, string> = {
  name: "name", status: "status", amountPaise: "amount", pricePaise: "price", note: "note", reason: "reason", plan: "plan",
  checkIn: "check-in", checkOut: "check-out", guestName: "guest", email: "email", number: "number", totalPaise: "total", spentOn: "date", hidden: "hidden",
};

const shown = (key: string, value: unknown): string => {
  if (value === null || value === undefined || value === "") return "empty";
  if (typeof value === "number" && /paise$/i.test(key)) return `₹${(value / 100).toLocaleString("en-IN", { minimumFractionDigits: value % 100 ? 2 : 0 })}`;
  if (typeof value === "boolean") return value ? "yes" : "no";
  if (typeof value === "object") return JSON.stringify(value);
  return String(value);
};

/** "name: Old → New" for each field that changed, or the values set when there is no before. */
export function changes(before: Record<string, unknown> | null, after: Record<string, unknown> | null): string[] {
  const out: string[] = [];
  const keys = [...new Set([...Object.keys(before ?? {}), ...Object.keys(after ?? {})])];
  for (const key of keys) {
    const b = before?.[key], a = after?.[key];
    if (JSON.stringify(b) === JSON.stringify(a)) continue;
    const label = FIELD_LABELS[key] ?? key.replace(/([A-Z])/g, " $1").toLowerCase();
    out.push(before && key in before ? `${label}: ${shown(key, b)} → ${shown(key, a)}` : `${label}: ${shown(key, a)}`);
  }
  return out;
}

/** The line a person reads: who did what, such as "Asha issued a bill". */
export function sentence(e: Pick<AuditView, "action" | "actorName" | "support">): string {
  const who = e.support ? (e.actorName ? `${e.actorName} (app owner's support)` : "The app owner's support") : e.actorName || "Someone";
  const what = LABELS[e.action] ?? e.action.replace(/[._]/g, " ");
  return `${who} ${what}`;
}
