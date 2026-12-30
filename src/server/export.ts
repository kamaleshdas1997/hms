import { recordAudit } from "./audit";
import { assertReady, scopeOf, type Actor } from "./auth";
import { withDb } from "./db";
import { AppError, ForbiddenError } from "./errors";
import { listExpenses } from "./expenses";
import { assertCsvAllowed } from "./limits";
import { getGstSummary } from "./gst-summary";
import { getReport } from "./reports";
import { rowsToXlsx } from "./xlsx";
import { expensesRows, gstRows, reportRows, type Cell } from "@/shared/csv";
import type { Range } from "@/shared/reports";

export const EXPORT_TYPES = ["report", "gst", "expenses"] as const;
export type ExportType = (typeof EXPORT_TYPES)[number];

const SHEET: Record<ExportType, string> = { report: "Income report", gst: "GST summary", expenses: "Expenses" };

/**
 * An Excel file of what the owner sees on screen. It is made from the same rows as the screen's figures, so the totals match.
 * Only the owner can export (the report permission), the plan must include export, and every export is written to the audit log.
 */
export async function exportReport(actor: Actor, type: string, range: Range, now = new Date()): Promise<{ bytes: Uint8Array; filename: string }> {
  assertReady(actor);
  const hotel = actor.hotel;
  if (!hotel) throw new AppError("Choose a hotel first.");
  if (!actor.permissions.has("report.view")) throw new ForbiddenError();
  if (!(EXPORT_TYPES as readonly string[]).includes(type)) throw new AppError("Choose what to export.");
  await assertCsvAllowed(actor);
  const kind = type as ExportType;
  const rows: Cell[][] =
    kind === "report" ? reportRows(await getReport(actor, range), hotel.name)
    : kind === "gst" ? gstRows(await getGstSummary(actor, range), hotel.name)
    : expensesRows(await listExpenses(actor, range), range, hotel.name);
  const bytes = await rowsToXlsx(rows, SHEET[kind], { creator: "Hotel management", now });
  await withDb(scopeOf(actor), (db) =>
    recordAudit(db, { actorId: actor.userId, hotelId: hotel.id, action: "report.export", entityType: "hotel", entityId: hotel.id, after: { type, from: range.from, to: range.to, bytes: bytes.length, format: "xlsx" } }),
  );
  return { bytes, filename: `${kind === "report" ? "income" : kind}-${range.from}-to-${range.to}.xlsx` };
}
