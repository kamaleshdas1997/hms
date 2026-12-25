/**
 * A fixed-window limit per key, kept in memory. Each running copy of the app counts on its own, so with several copies the
 * real limit is up to that many times higher. That still stops a script hammering one address, and the lockout on wrong
 * passwords (hms.security_settings) is counted in the database and holds across copies.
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

/** Pages where people type a password or ask for a reset email: 30 posts a minute from one address (RATE_LIMIT_AUTH_PER_MINUTE changes it). */
export const authLimiter = new RateLimiter(Number(process.env.RATE_LIMIT_AUTH_PER_MINUTE) || 30, 60_000);
/** The JSON APIs, devices syncing included: 300 a minute from one address (RATE_LIMIT_API_PER_MINUTE changes it). */
export const apiLimiter = new RateLimiter(Number(process.env.RATE_LIMIT_API_PER_MINUTE) || 300, 60_000);

/** The address of the caller, as set by the hosting platform's proxy. */
export function clientAddress(headers: Headers): string {
  return headers.get("x-forwarded-for")?.split(",")[0]?.trim() || headers.get("x-real-ip") || "unknown";
}
