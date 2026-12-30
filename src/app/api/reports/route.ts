import { AppError, ServerBusyError, ForbiddenError } from "@/server/errors";
import { getActor } from "@/server/request";
import { getGstSummary } from "@/server/gst-summary";
import { getLimitedReport, getReport } from "@/server/reports";
import { rangeFor, type RangeKind } from "@/shared/reports";

export const dynamic = "force-dynamic";

/** The report for a period: the owner's in full, a manager's without money figures (add `&report=gst` for the GST summary): `?kind=day|week|month|year&on=YYYY-MM-DD`, or `?from=…&to=…` for a custom period. */
export async function GET(request: Request) {
  const actor = await getActor();
  if (!actor || actor.mustChangePassword) return Response.json({ error: "Log in first." }, { status: 401 });
  const q = new URL(request.url).searchParams;
  const kind = q.get("kind") as RangeKind | null;
  const on = q.get("on") ?? "";
  const range = kind && kind !== "custom" && ["day", "week", "month", "year"].includes(kind) && /^\d{4}-\d{2}-\d{2}$/.test(on)
    ? rangeFor(kind, on)
    : { from: q.get("from") ?? "", to: q.get("to") ?? "" };
  try {
    if (q.get("report") === "gst") return Response.json(await getGstSummary(actor, range), { headers: { "Cache-Control": "no-store" } });
    // The owner gets every figure. Anyone else who works in the hotel gets the report without money figures (see getLimitedReport).
    if (!actor.permissions.has("report.view") && actor.hotel) {
      return Response.json(await getLimitedReport(actor, range), { headers: { "Cache-Control": "no-store" } });
    }
    return Response.json(await getReport(actor, range), { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    if (error instanceof ForbiddenError) return Response.json({ error: "Only the owner can see reports." }, { status: 403 });
    if (error instanceof AppError) return Response.json({ error: error.message }, { status: 400 });
    if (error instanceof ServerBusyError) return Response.json({ error: error.message }, { status: 503, headers: { "Retry-After": "5" } });
    throw error;
  }
}
