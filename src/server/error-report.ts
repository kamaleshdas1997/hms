import { withoutValues } from "./errors";

/**
 * What the log keeps about a failed request: the kind of error, its code, and where it happened. Never the query string
 * (which can hold a guest's name or phone), the body, or the full message of an error that is not meant for the person.
 */
export function describeRequestError(error: unknown, request: { path: string; method: string }, context: { routerKind: string; routeType: string }) {
  const safe = withoutValues(error);
  const e = safe instanceof Error ? safe : new Error("Unknown error");
  const known = e.constructor === Error && !("clientVersion" in e);
  return {
    event: "request_error",
    method: request.method,
    // Only the path, and ids in it are hidden.
    path: request.path.split("?")[0]!.replace(/[0-9a-f]{8}-[0-9a-f-]{27}/gi, ":id").replace(/\/api\/id-photos\/[^/]+/, "/api/id-photos/:token"),
    kind: `${context.routerKind} ${context.routeType}`,
    name: e.name,
    code: (e as { code?: string }).code,
    // Database errors were already cut down to codes. Other messages are cut to a short length.
    message: known || e.message.startsWith("Database error") ? e.message.slice(0, 200) : e.name,
  };
}
