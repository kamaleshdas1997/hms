/** An error whose message is safe and useful to show to the person. */
export class AppError extends Error {}

/**
 * The database did not answer in time, or the connection dropped. It is not a mistake of the person and not a rule of the
 * app, so it is deliberately not an AppError: sync must retry a change that met it, never treat it as a refusal.
 */
export class ServerBusyError extends Error {
  constructor() {
    super("The server was slow to answer, so this may not have gone through. Check, then try again.");
  }
}

/**
 * Whether an error from the database is a timeout or a dropped connection: Prisma's transaction and pool timeouts (P2028,
 * P2024), a raw query that timed out (P2010), a database that cannot be reached, and the connection errors of the driver.
 * Looked at before the message is cleaned, because the cleaning leaves only the code.
 */
export function isTransientDbError(error: unknown): boolean {
  if (!(error instanceof Error) || error instanceof AppError) return false;
  const code = (error as { code?: unknown }).code;
  if (code === "P2024" || code === "P2028" || code === "P1001" || code === "P1002" || code === "P1008" || code === "P1017") return true;
  const driver = pgError(error);
  // A statement that ran too long, a server that is shutting down or restarting, a connection that failed, too many connections.
  if (driver?.code && (TRANSIENT_STATES.has(driver.code) || driver.code.startsWith("08"))) return true;
  const messages = causes(error).map((e) => e.message).join(" ");
  return /Operation has timed out|timeout exceeded when trying to connect|Connection terminated|ECONNRESET|ETIMEDOUT|ECONNREFUSED|EPIPE|Can't reach database|Server has closed the connection|Unable to start a transaction in the given time|canceling statement due to (statement|user) timeout|idle-in-transaction timeout/i.test(messages) ||
    error.name === "PrismaClientInitializationError";
}

/** SQLSTATE codes that mean "try again": 57014 query cancelled (statement timeout), 57P01 to 57P03 server shutting down or starting, 53300 too many connections. */
const TRANSIENT_STATES = new Set(["57014", "57P01", "57P02", "57P03", "53300", "25P03"]);

/** The error and the errors under it. Drizzle wraps the driver's error in one whose message holds the SQL and its values. */
function causes(error: Error): Error[] {
  const out: Error[] = [];
  for (let e: unknown = error; e instanceof Error && out.length < 5; e = (e as { cause?: unknown }).cause) out.push(e);
  return out;
}

export interface PgError extends Error { code: string; constraint?: string; severity?: string }

/** The Postgres driver's own error (it has a five-character SQLSTATE and a severity), under whatever Drizzle wrapped it in, or null. */
export function pgError(error: unknown): PgError | null {
  if (!(error instanceof Error)) return null;
  for (const e of causes(error)) {
    const code = (e as { code?: unknown }).code;
    if (typeof code === "string" && /^[0-9A-Z]{5}$/.test(code) && "severity" in e) return e as PgError;
  }
  return null;
}

export class ForbiddenError extends AppError {
  constructor(message = "You do not have permission to do this.") {
    super(message);
  }
}

/**
 * Database errors can carry the values that were being saved (a guest's name or phone, for instance) in their message,
 * and the logs must not. A raw query error keeps its SQL state and its first line when that line is ours or about the
 * rules (a refused row, a missing permission, a broken constraint, an error raised by a trigger): those name tables and
 * constraints, never values. Anything else keeps only its code and the name of the constraint.
 * Messages meant for the person (AppError) and errors that are not from the database pass unchanged.
 */
const RULE_CLASSES = /^(23|42|40|P0)/;
export function withoutValues(error: unknown): unknown {
  if (!(error instanceof Error) || error instanceof AppError) return error;
  // Drizzle's message is "Failed query: <the SQL> params: <the values>", so it is never kept. The driver's error under it is: its message
  // names a rule or a constraint but no value (the values are in its `detail`, which is left out).
  const driver = pgError(error);
  if (driver) {
    const first = driver.message.split("\n")[0] ?? "";
    const rule = RULE_CLASSES.test(driver.code) && !/\(.*=.*\)/.test(first);
    const clean = new Error(`Database error ${driver.code}${rule ? `: ${first}` : driver.constraint ? ` (constraint ${driver.constraint})` : ""}`);
    clean.name = "DatabaseError";
    (clean as { code?: string }).code = driver.code;
    if (driver.constraint) (clean as { constraint?: string }).constraint = driver.constraint;
    return clean;
  }
  if (error.name === "DrizzleQueryError" || /^Failed query:/.test(error.message)) {
    const clean = new Error("Database error (a query failed)");
    clean.name = "DatabaseError";
    return clean;
  }
  const code = (error as { code?: unknown }).code;
  const databaseLike = /Prisma|Postgres|Database/i.test(error.name) || "clientVersion" in error || "meta" in error || (typeof code === "string" && /^(P\d{4}|\d{5})$/.test(code));
  if (!databaseLike) return error;
  const raw = /Code: `([0-9A-Z]{5})`\. Message: `([^\n`]*)/.exec(error.message);
  const state = raw?.[1];
  const description = state && RULE_CLASSES.test(state) ? raw![2]! : undefined;
  const constraint = /constraint "?([a-z0-9_]+)"?/i.exec(error.message)?.[1];
  const clean = new Error(
    description
      ? `Database error ${state}: ${description}`
      : `Database error${typeof code === "string" ? ` ${code}` : ""}${state ? ` ${state}` : ""}${constraint ? ` (constraint ${constraint})` : ""}${/duplicate key/i.test(error.message) ? ", duplicate key" : ""}`,
  );
  clean.name = error.name;
  if (typeof code === "string") (clean as { code?: string }).code = code;
  return clean;
}
