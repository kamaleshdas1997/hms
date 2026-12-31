import { AppError, ForbiddenError } from "@/server/errors";
import { DriveDisconnectedError, DriveUnavailableError } from "@/server/google-drive";
import { finishConnect } from "@/server/hotel-storage";
import { getActor } from "@/server/request";
import { publicHost, publicOrigin } from "@/server/request-origin";

export const dynamic = "force-dynamic";

const back = (request: Request, result: string, message?: string) => {
  const url = new URL("/hotel/settings", publicOrigin(request));
  url.searchParams.set("drive", result);
  if (message) url.searchParams.set("why", message.slice(0, 200));
  return Response.redirect(url, 303);
};

/** Google sends the owner back here with a one-time code. The code is traded for the connection, then the owner returns to the page. */
export async function GET(request: Request) {
  const actor = await getActor();
  if (!actor) return new Response("Log in first.", { status: 401, headers: { "Cache-Control": "no-store" } });
  const query = new URL(request.url).searchParams;
  const code = query.get("code");
  const state = query.get("state");
  // The owner pressed "Cancel" at Google, or Google refused: nothing was connected.
  if (query.get("error") || !code || !state) return back(request, "cancelled");
  try {
    await finishConnect(actor, code, state, fetch, new Date(), publicHost(request));
    return back(request, "connected");
  } catch (error) {
    if (error instanceof ForbiddenError) return new Response(error.message, { status: 403, headers: { "Cache-Control": "no-store" } });
    if (error instanceof AppError) return back(request, "failed", error.message);
    if (error instanceof DriveDisconnectedError || error instanceof DriveUnavailableError) return back(request, "failed", error.message);
    throw error;
  }
}
