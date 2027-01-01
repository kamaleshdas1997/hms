/**
 * The name of a hotel's own schema in the database. The app owner types it when the hotel is made. It is used as a SQL name and as the
 * search path of every request for the hotel, so it is held to a narrow set of characters, and it never changes once the hotel exists.
 */
export const SCHEMA_NAME_PATTERN = /^[a-z][a-z0-9_]{2,39}$/;

/** Names that already mean something in the database (ours, Supabase's and Postgres's): a hotel may not take one. */
export const RESERVED_SCHEMAS = new Set([
  "hms", "public", "auth", "storage", "extensions", "graphql", "graphql_public", "realtime", "vault", "net", "cron", "pgsodium",
  "pgsodium_masks", "supabase_functions", "supabase_migrations", "information_schema", "pg_catalog", "pg_toast", "postgres", "template",
  "template0", "template1", "pgbouncer", "pooler", "analytics", "_analytics", "_realtime", "drizzle", "prisma", "test", "temp",
]);

/** What is wrong with a schema name, in words, or null when it is fine. */
export function schemaNameProblem(raw: string): string | null {
  const name = raw.trim();
  if (!name) return "Enter the name of the hotel's schema.";
  if (name !== name.toLowerCase()) return "Write the schema name in lowercase letters only.";
  if (name.length < 3 || name.length > 40) return "A schema name has 3 to 40 characters.";
  if (!/^[a-z]/.test(name)) return "A schema name must start with a letter.";
  if (!SCHEMA_NAME_PATTERN.test(name)) return "A schema name can only have lowercase letters, digits and underscores.";
  if (name.startsWith("pg_")) return "A schema name cannot start with pg_: Postgres keeps that. Choose another one.";
  if (name.startsWith("hms_")) return "A schema name cannot start with hms_: the app keeps that. Choose another one.";
  if (RESERVED_SCHEMAS.has(name)) return `The name ${name} is kept for the system (it is a name Postgres or Supabase uses). Choose another one.`;
  return null;
}
