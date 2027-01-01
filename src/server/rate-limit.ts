import { createHmac } from "node:crypto";
import { sql } from "drizzle-orm";
import { withDb } from "./db";

/**
 * A fixed-window limit per key, kept in memory. Each running copy of the app counts on its own, so with several copies the
 * real limit is up to that many times higher. It is the first, cheap layer: it stops a script hammering one address without
 * a database call. `sharedLimit` below counts in the database, so that its limit holds across copies.
 */
export class RateLimiter {
  private hits = new Map<string, { windowStart: number; count: number }>();
  constructor(private limit: number, private windowMs: number) {}

  /** Counts one request. Returns the seconds to wait when the key is over its limit, otherwise null. */
  take(key: string, now = Date.now()): number | null {
    if (this.hits.size > 10_000) for (const [k, v] of this.hits) if (now - v.windowStart >= this.windowMs) this.hits.delete(k);
    const hit = this.hits.get(key);
    if (!hit || now - hit.windowStart >= this.windowMs) {
      this.hits.set(key, { windowStart: now, count: 1 });
      return null;
    }
    hit.count += 1;
    return hit.count > this.limit ? Math.max(1, Math.ceil((hit.windowStart + this.windowMs - now) / 1000)) : null;
  }
}

const perMinute = (name: string, fallback: number) => Number(process.env[name]) || fallback;

/** Pages where people type a password or ask for a reset email: 30 posts a minute from one address (RATE_LIMIT_AUTH_PER_MINUTE changes it). */
export const AUTH_PER_MINUTE = perMinute("RATE_LIMIT_AUTH_PER_MINUTE", 30);
export const authLimiter = new RateLimiter(AUTH_PER_MINUTE, 60_000);
/** The JSON APIs, devices syncing included: 300 a minute from one address (RATE_LIMIT_API_PER_MINUTE changes it). */
export const apiLimiter = new RateLimiter(perMinute("RATE_LIMIT_API_PER_MINUTE", 300), 60_000);
/** Syncing: 60 sends a minute from one device of one person (RATE_LIMIT_SYNC_PER_MINUTE). A device sends every 30 seconds and after each save. */
export const SYNC_PER_MINUTE = perMinute("RATE_LIMIT_SYNC_PER_MINUTE", 60);
/** CSV exports and Form C: 20 a minute for one person (RATE_LIMIT_EXPORT_PER_MINUTE). Each one reads a whole period. */
export const EXPORT_PER_MINUTE = perMinute("RATE_LIMIT_EXPORT_PER_MINUTE", 20);

/** The address of the caller, as set by the hosting platform's proxy. */
export function clientAddress(headers: Headers): string {
  return headers.get("x-forwarded-for")?.split(",")[0]?.trim() || headers.get("x-real-ip") || "unknown";
}

/** What is stored for a caller: a keyed hash, so that no address, person or device appears in the clear. */
export function hashedKey(parts: string[]): string {
  const salt = process.env.RATE_LIMIT_SALT || process.env.SUPABASE_SECRET_KEY || "hms";
  return createHmac("sha256", salt).update(parts.join("\u0000")).digest("hex");
}

/**
 * Counts one request in the database, so that the limit holds however many copies of the app run. Returns the seconds to
 * wait when over the limit, otherwise null. If the database cannot be reached it returns null: people keep working, and the
 * limit in memory still applies. The cost is one small write per call, so use it for logins, sync and exports and not for every request.
 */
export async function sharedLimit(parts: string[], max: number, windowSecs = 60, at?: Date): Promise<number | null> {
  try {
    const { rows } = await withDb({}, (db) =>
      db.execute<{ wait: number }>(sql`select hms.rate_limit_take(${hashedKey(parts)}, ${max}::int, ${windowSecs}::int, ${(at ?? new Date()).toISOString()}::timestamptz) as wait`),
    );
    const row = rows[0];
    return row && row.wait > 0 ? row.wait : null;
  } catch {
    return null;
  }
}

/** The answer for a caller who is over a limit. `Retry-After` is what a device waits before sending again. */
export function tooMany(seconds: number): Response {
  return Response.json(
    { error: "Too many requests. Wait a little and try again.", code: "rate_limited" },
    { status: 429, headers: { "Retry-After": String(seconds), "Cache-Control": "no-store" } },
  );
}
