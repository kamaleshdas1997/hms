import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { withDb } from "@/server/db";
import { describeRequestError } from "@/server/error-report";
import { AppError, ServerBusyError, isTransientDbError, withoutValues } from "@/server/errors";
import { RateLimiter, clientAddress } from "@/server/rate-limit";
import { securityHeaders } from "@/shared/security-headers";

describe("rate limits", () => {
  it("lets a caller make its allowance, then asks it to wait, and starts a new window later", () => {
    const limiter = new RateLimiter(3, 60_000);
    expect([1, 2, 3].map(() => limiter.take("a", 1000))).toEqual([null, null, null]);
    expect(limiter.take("a", 2000)).toBe(59);
    expect(limiter.take("b", 2000)).toBeNull(); // another caller is not affected
    expect(limiter.take("a", 61_000)).toBeNull();
  });
  it("uses the first address the platform proxy reports", () => {
    expect(clientAddress(new Headers({ "x-forwarded-for": "1.2.3.4, 10.0.0.1" }))).toBe("1.2.3.4");
    expect(clientAddress(new Headers())).toBe("unknown");
  });
});

describe("security headers", () => {
  const headers = Object.fromEntries(securityHeaders({ supabaseUrl: "https://abc.supabase.co/" }).map((h) => [h.key, h.value]));
  it("stops framing, sniffing and plain http, and allows the camera only for this site", () => {
    expect(headers["X-Frame-Options"]).toBe("DENY");
    expect(headers["X-Content-Type-Options"]).toBe("nosniff");
    expect(headers["Strict-Transport-Security"]).toMatch(/max-age=\d+/);
    expect(headers["Permissions-Policy"]).toContain("camera=(self)");
    expect(headers["Permissions-Policy"]).toContain("geolocation=()");
  });
  it("lets scripts and connections come only from this site and Supabase, never framed, with no plugins", () => {
    const csp = headers["Content-Security-Policy"]!;
    expect(csp).toContain("default-src 'self'");
    expect(csp).toContain("connect-src 'self' blob: https://abc.supabase.co");
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).toContain("object-src 'none'");
    expect(csp).not.toContain("unsafe-eval");
  });
  it("allows eval only while developing", () => {
    expect(securityHeaders({ dev: true }).find((h) => h.key === "Content-Security-Policy")!.value).toContain("'unsafe-eval'");
  });
});

describe("errors in the log", () => {
  it("never carry a guest's details out of the database layer", async () => {
    const value = "Secret Guest Name 9876501234";
    // Postgres repeats the bad value in its message: the layer under every query must not pass it on.
    const caught = await withDb({}, (db) => db.execute(sql`select cast(${value} as integer)`)).catch((e: unknown) => e);
    expect(caught).toBeInstanceOf(Error);
    expect((caught as Error).message).not.toContain("Secret");
    expect((caught as Error).message).not.toContain("9876501234");
    expect((caught as Error).message).toMatch(/^Database error/);
  });

  it("keeps what a refused row or a missing permission says, because it names no values", async () => {
    const caught = await withDb({}, (db) => db.execute(sql`insert into hms.security_settings (id) values (true)`)).catch((e: unknown) => e);
    expect((caught as Error).message).toBe("Database error 42501: permission denied for table security_settings");
  });

  it("keeps the code and the constraint, drops the values, and leaves messages meant for the person alone", () => {
    const raw = Object.assign(new Error('duplicate key value violates unique constraint "guests_phone_key" Key (phone)=(9876501234)'), { name: "PrismaClientKnownRequestError", code: "P2002" });
    const cleaned = withoutValues(raw) as Error & { code?: string };
    expect(cleaned.code).toBe("P2002");
    expect(cleaned.message).toBe("Database error P2002 (constraint guests_phone_key), duplicate key");
    expect(withoutValues(new AppError("That room is taken."))).toBeInstanceOf(AppError);
  });

  it("is described without the query string, ids, or an unexpected message", () => {
    const raw = Object.assign(new Error("Invalid prisma.guest.create() invocation: name: 'Secret Guest Name'"), { name: "PrismaClientValidationError", clientVersion: "7" });
    const out = describeRequestError(raw, { path: `/api/reports?from=2027-01-01&guest=Secret+Guest+Name`, method: "GET" }, { routerKind: "App Router", routeType: "route" });
    expect(JSON.stringify(out)).not.toContain("Secret");
    expect(out.path).toBe("/api/reports");
    const other = describeRequestError(new TypeError("Cannot read 'Secret Guest Name'"), { path: `/hotel/rooms/${randomUUID()}`, method: "POST" }, { routerKind: "App Router", routeType: "action" });
    expect(JSON.stringify(other)).not.toContain("Secret");
    expect(other.path).toBe("/hotel/rooms/:id");
  });
});

describe("a slow or dropped database", () => {
  const prisma = (code: string, message = "") => Object.assign(new Error(message), { name: "PrismaClientKnownRequestError", code });

  it("is recognised from its code or its message", () => {
    expect(isTransientDbError(prisma("P2028"))).toBe(true);
    expect(isTransientDbError(prisma("P2024"))).toBe(true);
    expect(isTransientDbError(prisma("P2010", "Raw query failed. Code: `N/A`. Message: `Operation has timed out`"))).toBe(true);
    expect(isTransientDbError(new Error("Connection terminated unexpectedly"))).toBe(true);
  });

  it("does not mistake a refused row, a missing record or a message for the person", () => {
    expect(isTransientDbError(prisma("P2002", "Unique constraint failed"))).toBe(false);
    expect(isTransientDbError(prisma("P2025"))).toBe(false);
    expect(isTransientDbError(new AppError("That room is taken."))).toBe(false);
    expect(isTransientDbError("a string")).toBe(false);
  });

  it("is not an AppError, so sync retries the change instead of refusing it", () => {
    expect(new ServerBusyError()).not.toBeInstanceOf(AppError);
    expect(new ServerBusyError().message).toContain("may not have gone through");
  });
});
