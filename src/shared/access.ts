import { addDays } from "./bookings";
import type { Day } from "./offline";

/** active: full use. grace: the plan has ended but full use goes on for a few days. readonly: view and export only. */
export type PlanState = "active" | "grace" | "readonly";

export interface PlanAccess {
  state: PlanState;
  /** The last day the plan covers, or null when it has no end. */
  endsOn: Day | null;
  /** The last day of the grace period, or null when the plan has no end. */
  graceEndsOn: Day | null;
  /** Whole days from today to the last day of the plan (0 on that day), or null. Negative once it has ended. */
  daysLeft: number | null;
}

export const REMINDER_DAYS = [7, 3, 1] as const;

const daysBetween = (from: Day, to: Day) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);

/** The state of a plan today. The plan covers its last day in full; the grace period counts from the day after. */
export function planAccess(plan: { endsOn: Day | null; graceDays: number }, today: Day): PlanAccess {
  if (!plan.endsOn) return { state: "active", endsOn: null, graceEndsOn: null, daysLeft: null };
  const graceEndsOn = addDays(plan.endsOn, plan.graceDays);
  const daysLeft = daysBetween(today, plan.endsOn);
  const state: PlanState = today <= plan.endsOn ? "active" : today <= graceEndsOn ? "grace" : "readonly";
  return { state, endsOn: plan.endsOn, graceEndsOn, daysLeft };
}

/** The line shown to the owner as the end approaches (7, 3 and 1 day before, and on the day), or after it. Null when there is nothing to say. */
export function planNotice(access: PlanAccess, role: "owner" | "manager"): string | null {
  const who = role === "owner" ? "Renew the plan to keep using the app." : "Ask the owner to renew the plan.";
  if (access.state === "readonly") return `The plan ended on ${access.endsOn}. The hotel is read-only: you can look and export, but not add or change. ${who}`;
  if (access.state === "grace") return `The plan ended on ${access.endsOn}. Full use goes on until ${access.graceEndsOn}, then the hotel becomes read-only. ${who}`;
  const left = access.daysLeft;
  if (left === null || left > REMINDER_DAYS[0]) return null;
  if (left === 0) return `The plan ends today. ${who}`;
  return `The plan ends in ${left} ${left === 1 ? "day" : "days"}, on ${access.endsOn}. ${who}`;
}

/**
 * Whether a change made on a device is allowed while the hotel is read-only. A guest already checked in can still be
 * checked out and billed, and money and room status can still be recorded; nothing else can be added or changed.
 */
export function allowedWhenReadOnly(table: string, existingBookingStatus: string | null): boolean {
  if (table === "payments" || table === "bills" || table === "roomStatus") return true;
  if (table === "bookings") return existingBookingStatus === "checked_in";
  return false;
}

export const READ_ONLY_MESSAGE = "The plan has ended and the hotel is read-only. You can look and export, but not add or change. Ask the owner to renew the plan.";
