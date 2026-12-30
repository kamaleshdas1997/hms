import { AppError, ForbiddenError, ServerBusyError } from "@/server/errors";
import { buildPoliceReport, policeReportInfo } from "@/server/police-report";
import { EXPORT_PER_MINUTE, sharedLimit, tooMany } from "@/server/rate-limit";
import { getActor } from "@/server/request";

export const dynamic = "force-dynamic";
/** A file with a hundred bookings reads up to three hundred pictures from storage. */
export const maxDuration = 60;

/**
 * The monthly police register as an Excel file: `?month=2027-04&part=1`. `?month=2027-04&info=1` says how many bookings the
 * month has and how many files they make. Only for people who may view IDs; each file is written to the audit log.
 */
export async function GET(request: Request) {
  const actor = await getActor();
  if (!actor || actor.mustChangePassword) return Response.json({ error: "Log in first." }, { status: 401 });
  const wait = await sharedLimit(["export", actor.userId], EXPORT_PER_MINUTE);
  if (wait !== null) return tooMany(wait);
  const q = new URL(request.url).searchParams;
  const month = q.get("month") ?? "";
  try {
    if (q.get("info")) return Response.json(await policeReportInfo(actor, month), { headers: { "Cache-Control": "no-store" } });
    const file = await buildPoliceReport(actor, month, Number(q.get("part") ?? "1"));
    return new Response(file.bytes as BodyInit, {
      headers: {
        "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": `attachment; filename="${file.filename}"`,
        "Cache-Control": "no-store",
        "X-Report-Parts": String(file.parts),
      },
    });
  } catch (error) {
    if (error instanceof ForbiddenError) return Response.json({ error: error.message }, { status: 403 });
    if (error instanceof AppError) return Response.json({ error: error.message }, { status: 400 });
    if (error instanceof ServerBusyError) return Response.json({ error: error.message }, { status: 503, headers: { "Retry-After": "5" } });
    throw error;
  }
}
