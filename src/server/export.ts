import { recordAudit } from "./audit";
import { assertReady, scopeOf, type Actor } from "./auth";
import { withDb } from "./db";
import { AppError, ForbiddenError } from "./errors";
import { listExpenses } from "./expenses";
import { assertCsvAllowed } from "./limits";
import { getGstSummary } from "./gst-summary";
import { getReport } from "./reports";
import { expensesCsv, gstCsv, reportCsv } from "@/shared/csv";
import type { Range } from "@/shared/reports";

export const EXPORT_TYPES = ["report", "gst", "expenses"] as const;
export type ExportType = (typeof EXPORT_TYPES)[number];

/**
 * A CSV of what the owner sees on screen. It is made by the same functions as the screen, so the totals match. Only the
 * owner can export (the report permission), and every export is written to the audit log.
 */
export async function exportCsv(actor: Actor, type: string, range: Range): Promise<{ csv: string; filename: string }> {
  assertReady(actor);
  const hotel = actor.hotel;
  if (!hotel) throw new AppError("Choose a hotel first.");
  if (!actor.permissions.has("report.view")) throw new ForbiddenError();
  if (!(EXPORT_TYPES as readonly string[]).includes(type)) throw new AppError("Choose what to export.");
  await assertCsvAllowed(actor);
  const csv =
    type === "report" ? reportCsv(await getReport(actor, range), hotel.name)
    : type === "gst" ? gstCsv(await getGstSummary(actor, range), hotel.name)
    : expensesCsv(await listExpenses(actor, range), range, hotel.name);
  await withDb(scopeOf(actor), (db) =>
    recordAudit(db, { actorId: actor.userId, hotelId: hotel.id, action: "report.export", entityType: "hotel", entityId: hotel.id, after: { type, from: range.from, to: range.to, bytes: csv.length } }),
  );
  return { csv, filename: `${type === "report" ? "income" : type}-${range.from}-to-${range.to}.csv` };
}
