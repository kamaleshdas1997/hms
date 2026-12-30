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
  return /Operation has timed out|timeout exceeded when trying to connect|Connection terminated|ECONNRESET|ETIMEDOUT|ECONNREFUSED|EPIPE|Can't reach database|Server has closed the connection|Unable to start a transaction in the given time/i.test(error.message) ||
    error.name === "PrismaClientInitializationError";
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
