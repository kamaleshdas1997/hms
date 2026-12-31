import { DrizzleQueryError } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { AppError, ServerBusyError, isTransientDbError, pgError, withoutValues } from "@/server/errors";

/** An error as the Postgres driver makes it: a SQLSTATE, a severity, and a detail that holds the values. */
function driverError(code: string, message: string, extra: Record<string, unknown> = {}) {
  return Object.assign(new Error(message), { name: "error", code, severity: "ERROR", ...extra });
}
/** What Drizzle throws: its own message holds the SQL and the values, and the driver's error is the cause. */
const wrapped = (sql: string, params: unknown[], cause: Error) => new DrizzleQueryError(sql, params, cause);

describe("errors of the Postgres driver, under Drizzle's wrapper", () => {
  const unique = driverError("23505", 'duplicate key value violates unique constraint "guests_pkey"', {
    constraint: "guests_pkey", detail: "Key (id)=(7d9a) already exists.",
  });

  it("finds the driver's error under the wrapper, and nothing in an ordinary error", () => {
    expect(pgError(wrapped("insert into guests", ["Asha Rao"], unique))).toBe(unique);
    expect(pgError(unique)).toBe(unique);
    expect(pgError(new Error("plain"))).toBeNull();
    expect(pgError(new TypeError("fetch failed"))).toBeNull();
  });

  it("keeps no value: not the SQL, not the parameters, not the detail", () => {
    const clean = withoutValues(wrapped("insert into hms.guests (name, phone) values ($1, $2)", ["Asha Rao", "9845012345"], unique)) as Error & { code?: string };
    expect(clean.message).not.toMatch(/Asha|9845012345|insert into|params|Failed query|7d9a|Key \(/);
    expect(clean.message).toContain("23505");
    expect(clean.code).toBe("23505"); // what callers look at for a clash
  });

  it("keeps the first line of a refused row, which names a table and a rule but no value", () => {
    const refused = driverError("42501", 'new row violates row-level security policy for table "bills"');
    expect((withoutValues(wrapped("insert into bills", ["x"], refused)) as Error).message).toBe('Database error 42501: new row violates row-level security policy for table "bills"');
  });

  it("drops a first line that holds a value", () => {
    const odd = driverError("23514", "check failed for (name)=(Asha Rao)");
    expect((withoutValues(wrapped("update guests", ["Asha Rao"], odd)) as Error).message).not.toContain("Asha");
  });

  it("cleans a failed query whose cause is not the driver's, too", () => {
    const failed = wrapped("select * from guests where name = $1", ["Asha Rao"], new Error("socket hang up"));
    expect((withoutValues(failed) as Error).message).toBe("Database error (a query failed)");
  });

  it("leaves a message meant for the person, and what is not a database error, as it was", () => {
    const refusal = new AppError("Room 4 is booked.");
    expect(withoutValues(refusal)).toBe(refusal);
    const other = new RangeError("not a database error");
    expect(withoutValues(other)).toBe(other);
  });
});

describe("what counts as a timeout or a dropped connection", () => {
  it("is a statement that ran too long, a server going away, and a connection that failed", () => {
    for (const code of ["57014", "57P01", "57P02", "57P03", "53300", "08006", "08003", "08001"]) {
      expect(isTransientDbError(wrapped("select 1", [], driverError(code, "x"))), code).toBe(true);
    }
  });

  it("is the driver's connection errors, however they are wrapped", () => {
    expect(isTransientDbError(wrapped("select 1", [], new Error("Connection terminated unexpectedly")))).toBe(true);
    expect(isTransientDbError(new Error("timeout exceeded when trying to connect"))).toBe(true);
    expect(isTransientDbError(wrapped("select 1", [], Object.assign(new Error("read ECONNRESET"), { code: "ECONNRESET" })))).toBe(true);
  });

  it("is not a refusal, a missing table, a duplicate key or a message meant for the person", () => {
    for (const code of ["23505", "42501", "42P01", "23514", "22012"]) expect(isTransientDbError(wrapped("x", [], driverError(code, "y"))), code).toBe(false);
    expect(isTransientDbError(new AppError("Connection terminated"))).toBe(false);
    expect(isTransientDbError(new ServerBusyError())).toBe(false);
  });
});
