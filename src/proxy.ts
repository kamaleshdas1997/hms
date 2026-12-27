import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { LOGIN_COOKIE } from "@/server/cookies";
import { env } from "@/server/env";
import { AUTH_PER_MINUTE, apiLimiter, authLimiter, clientAddress, sharedLimit } from "@/server/rate-limit";

/**
 * Renews the Supabase token before a page runs, because pages cannot set cookies.
 * It does not decide who may see what: each page and action does that itself.
 */
const AUTH_PAGES = ["/login", "/forgot-password", "/reset-password", "/change-password", "/account/security"];

export async function proxy(request: NextRequest) {
  const path = request.nextUrl.pathname;
  const address = clientAddress(request.headers);
  const guarded = request.method === "POST" && AUTH_PAGES.includes(path);
  // The login and password pages count in the database as well, so the limit holds across copies of the app.
  const limited = path.startsWith("/api/")
    ? apiLimiter.take(`api:${address}`)
    : guarded
      ? (authLimiter.take(`auth:${address}`) ?? (await sharedLimit(["auth", address], AUTH_PER_MINUTE)))
      : null;
  if (limited !== null) {
    return new NextResponse("Too many requests. Wait a little and try again.", { status: 429, headers: { "Retry-After": String(limited), "Cache-Control": "no-store" } });
  }
  let response = NextResponse.next({ request });
  const supabase = createServerClient(
    env("NEXT_PUBLIC_SUPABASE_URL"),
    env("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY"),
    {
      cookieOptions: LOGIN_COOKIE,
      cookies: {
        getAll: () => request.cookies.getAll(),
        setAll: (changed, headers) => {
          for (const { name, value } of changed) request.cookies.set(name, value);
          response = NextResponse.next({ request });
          for (const { name, value, options } of changed) response.cookies.set(name, value, options);
          for (const [name, value] of Object.entries(headers)) response.headers.set(name, value);
        },
      },
    },
  );
  await supabase.auth.getClaims();
  return response;
}

// Files that are the same for everyone skip the login check, so that they also load
// when the person is offline or logged out.
export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico|sw.js|manifest.webmanifest|icons/|offline).*)"],
};
