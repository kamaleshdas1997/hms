import { AppError, ForbiddenError } from "@/server/errors";
import { DriveDisconnectedError, DriveUnavailableError } from "@/server/google-drive";
import { openPhoto } from "@/server/id-photos";
import { getActor } from "@/server/request";

export const dynamic = "force-dynamic";

/** Opens one ID photo from a short-lived link. Needs internet, so every view is logged. */
export async function GET(_request: Request, { params }: { params: Promise<{ token: string }> }) {
  const actor = await getActor();
  if (!actor) return new Response("Log in first.", { status: 401, headers: { "Cache-Control": "no-store" } });
  try {
    const { mime, bytes } = await openPhoto(actor, (await params).token);
    return new Response(Buffer.from(bytes), { headers: { "Content-Type": mime, "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", "Content-Disposition": "inline" } });
  } catch (error) {
    // The hotel keeps its photos in a Google Drive that does not answer, or that the owner must connect again: try again later.
    if (error instanceof DriveDisconnectedError || error instanceof DriveUnavailableError) return new Response(error.message, { status: 503, headers: { "Cache-Control": "no-store" } });
    if (error instanceof ForbiddenError) return new Response(error.message, { status: 403, headers: { "Cache-Control": "no-store" } });
    if (error instanceof AppError) return new Response(error.message, { status: 410, headers: { "Cache-Control": "no-store" } });
    throw error;
  }
}
