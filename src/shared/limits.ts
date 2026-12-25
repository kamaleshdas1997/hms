import type { Terms } from "./plans";
import { dayOf, type Day } from "./offline";

export interface Usage {
  planName: string;
  rooms: { used: number; limit: number | null };
  staff: { used: number; limit: number | null };
  /** Months of report history the plan allows, or null for all of it. */
  reportMonths: number | null;
  /** The earliest day a report can start from, or null for no limit. */
  reportsFrom: Day | null;
  csvExport: boolean;
}

/** How many more of something can be added, or null when there is no limit. */
export const roomLeft = (used: number, limit: number | null): number | null => (limit === null ? null : Math.max(0, limit - used));

/** The message for going over a limit, in plain words. */
export function overLimitMessage(what: "rooms" | "staff", used: number, limit: number, adding: number, planName: string): string {
  const noun = what === "rooms" ? (limit === 1 ? "room" : "rooms") : limit === 1 ? "manager" : "managers";
  const left = Math.max(0, limit - used);
  return `The ${planName} plan allows ${limit} ${noun} and you have ${used}. ${
    left === 0 ? "You cannot add more" : `You can add ${left} more, not ${adding}`
  } until you move to a bigger plan. Nothing you already have is removed.`;
}

/** The earliest day a plan lets a report start from: `months` months before today. */
export function reportsFrom(terms: Pick<Terms, "reportMonths">, today: Day): Day | null {
  if (terms.reportMonths === null) return null;
  const [y, m, d] = today.split("-").map(Number) as [number, number, number];
  const target = new Date(Date.UTC(y, m - 1 - terms.reportMonths, 1));
  const last = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  target.setUTCDate(Math.min(d, last));
  return target.toISOString().slice(0, 10);
}

export const todayIn = (timeZone: string, now = new Date()): Day => dayOf(now, timeZone);

export function historyMessage(months: number, from: Day, planName: string): string {
  return `The ${planName} plan shows reports for the last ${months} months, from ${from}. Choose a later start day, or move to a bigger plan.`;
}
