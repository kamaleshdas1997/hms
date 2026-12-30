import { AppError, ServerBusyError, ForbiddenError } from "@/server/errors";
import { exportReport } from "@/server/export";
import { EXPORT_PER_MINUTE, sharedLimit, tooMany } from "@/server/rate-limit";
import { getActor } from "@/server/request";

export const dynamic = "force-dynamic";

/** An Excel file of the owner's report: `?type=report|gst|expenses&from=YYYY-MM-DD&to=YYYY-MM-DD`. See `exportReport`. */
export async function GET(request: Request) {
  const actor = await getActor();
  if (!actor || actor.mustChangePassword) return Response.json({ error: "Log in first." }, { status: 401 });
  const wait = await sharedLimit(["export", actor.userId], EXPORT_PER_MINUTE);
  if (wait !== null) return tooMany(wait);
  const q = new URL(request.url).searchParams;
  try {
    const { bytes, filename } = await exportReport(actor, q.get("type") ?? "", { from: q.get("from") ?? "", to: q.get("to") ?? "" });
    return new Response(bytes as BodyInit, {
      headers: { "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "Content-Disposition": `attachment; filename="${filename}"`, "Cache-Control": "no-store" },
    });
  } catch (error) {
    if (error instanceof ForbiddenError) return Response.json({ error: "Only the owner can export." }, { status: 403 });
    if (error instanceof AppError) return Response.json({ error: error.message }, { status: 400 });
    if (error instanceof ServerBusyError) return Response.json({ error: error.message }, { status: 503, headers: { "Retry-After": "5" } });
    throw error;
  }
}
