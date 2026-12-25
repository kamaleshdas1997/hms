/** An error whose message is safe and useful to show to the person. */
export class AppError extends Error {}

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
