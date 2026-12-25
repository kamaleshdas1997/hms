import { describeRequestError } from "./server/error-report";

/** Next.js calls this for every error a page or API raises. Only a safe summary reaches the log. */
export async function onRequestError(error: unknown, request: { path: string; method: string }, context: { routerKind: string; routeType: string }) {
  console.error(JSON.stringify(describeRequestError(error, request, context)));
}
