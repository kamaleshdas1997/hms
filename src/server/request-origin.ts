/**
 * The address the person used to reach the app, as the browser sees it. Behind a proxy (Vercel and others) the request's own URL
 * can name an inner address, so the forwarded headers come first.
 */
export function publicHost(request: Request): string {
  const first = (value: string | null) => value?.split(",")[0]?.trim() || null;
  return first(request.headers.get("x-forwarded-host")) ?? first(request.headers.get("host")) ?? new URL(request.url).host;
}

export function publicOrigin(request: Request): string {
  const url = new URL(request.url);
  const proto = request.headers.get("x-forwarded-proto")?.split(",")[0]?.trim() || url.protocol.replace(":", "");
  return `${proto}://${publicHost(request)}`;
}
