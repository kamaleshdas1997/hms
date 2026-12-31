import { ForbiddenError } from "@/server/errors";
import { startConnect } from "@/server/hotel-storage";
import { getActor } from "@/server/request";
import { publicHost, publicOrigin } from "@/server/request-origin";

export const dynamic = "force-dynamic";

/** The hotel's owner starts connecting their Google Drive: they are sent to Google to sign in and allow it. */
export async function GET(request: Request) {
  const actor = await getActor();
  if (!actor) return new Response("Log in first.", { status: 401, headers: { "Cache-Control": "no-store" } });
  try {
    return Response.redirect(startConnect(actor, new Date(), publicHost(request)), 303);
  } catch (error) {
    if (error instanceof ForbiddenError) return new Response(error.message, { status: 403, headers: { "Cache-Control": "no-store" } });
    // Google is not set up on the server (no keys): back to the page, which says so.
    return Response.redirect(new URL("/hotel/settings?drive=unavailable", publicOrigin(request)), 303);
  }
}
