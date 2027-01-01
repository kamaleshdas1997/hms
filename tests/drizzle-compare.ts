import { getTableConfig, PgTable } from "drizzle-orm/pg-core";
import { is } from "drizzle-orm";
import * as schema from "@/server/schema";

type Query = (sql: string) => Promise<{ rows: Record<string, unknown>[] }>;

/** Every table written in src/server/schema, with its configuration. */
export function describedTables() {
  return (Object.values(schema) as unknown[]).filter((value): value is PgTable => is(value, PgTable)).map((table) => getTableConfig(table));
}

/** Postgres and Drizzle write the same type in different ways: bring both to one form. */
function typeKey(text: string): string {
  return text
    .replace(/"/g, "")
    .replace(/^hms\./, "")
    .replace(/\s+\(/g, "(") // Drizzle writes "timestamp (6)", Postgres "timestamp(6)"
    .replace(/\s+/g, " ")
    .replace("character varying", "varchar")
    .toLowerCase()
    .trim();
}

/**
 * What is different between the tables described in `src/server/schema` and the database, as sentences. Empty when they match:
 * the tables, each column's name, type and whether it may be empty, and how many foreign keys, check rules and policies each has.
 * The platform's tables are compared with the `hms` schema, and a hotel's tables with the schema of the hotel given.
 */
export async function schemaDifferences(query: Query, hotelSchema: string): Promise<string[]> {
  const platform = describedTables().filter((t) => t.schema === "hms");
  const hotel = describedTables().filter((t) => t.schema === undefined);
  return [...(await compare(query, "hms", platform)), ...(await compare(query, hotelSchema, hotel))];
}

async function compare(query: Query, namespace: string, described: ReturnType<typeof describedTables>): Promise<string[]> {
  const problems: string[] = [];
  const columns = (await query(`
    select c.relname as "table", a.attname as "column", format_type(a.atttypid, a.atttypmod) as type, a.attnotnull as "notNull"
    from pg_attribute a join pg_class c on c.oid = a.attrelid join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = '${namespace}' and c.relkind = 'r' and a.attnum > 0 and not a.attisdropped`)).rows as
    { table: string; column: string; type: string; notNull: boolean }[];
  const counts = async (what: string, sql: string) => new Map((await query(sql)).rows.map((r) => [r.table as string, Number(r.n)])) as Map<string, number> & { what?: string };
  const foreignKeys = await counts("foreign keys", `select c.relname as "table", count(*) as n from pg_constraint k join pg_class c on c.oid = k.conrelid join pg_namespace n on n.oid = c.relnamespace where n.nspname = '${namespace}' and k.contype = 'f' group by 1`);
  const checks = await counts("checks", `select c.relname as "table", count(*) as n from pg_constraint k join pg_class c on c.oid = k.conrelid join pg_namespace n on n.oid = c.relnamespace where n.nspname = '${namespace}' and k.contype = 'c' and k.conname not like '%\\_own\\_hotel' group by 1`);
  const policies = await counts("policies", `select tablename as "table", count(*) as n from pg_policies where schemaname = '${namespace}' group by 1`);

  const inDatabase = new Map<string, Map<string, { type: string; notNull: boolean }>>();
  for (const c of columns) {
    if (!inDatabase.has(c.table)) inDatabase.set(c.table, new Map());
    inDatabase.get(c.table)!.set(c.column, { type: c.type, notNull: c.notNull });
  }
  const names = new Set(described.map((t) => t.name));
  for (const name of inDatabase.keys()) if (!names.has(name)) problems.push(`The table ${name} is in the database but not described.`);
  for (const t of described) {
    const real = inDatabase.get(t.name);
    if (!real) { problems.push(`The table ${t.name} is described but not in the database.`); continue; }
    const mine = new Set(t.columns.map((c) => c.name));
    for (const name of real.keys()) if (!mine.has(name)) problems.push(`${t.name}.${name} is in the database but not described.`);
    for (const c of t.columns) {
      const there = real.get(c.name);
      if (!there) { problems.push(`${t.name}.${c.name} is described but not in the database.`); continue; }
      if (typeKey(c.getSQLType()) !== typeKey(there.type)) problems.push(`${t.name}.${c.name}: described as ${c.getSQLType()}, the database has ${there.type}.`);
      if (c.notNull !== there.notNull) problems.push(`${t.name}.${c.name}: described ${c.notNull ? "not null" : "nullable"}, the database has ${there.notNull ? "not null" : "nullable"}.`);
    }
    const same = (what: string, mineN: number, realN: number | undefined) => {
      if (mineN !== (realN ?? 0)) problems.push(`${t.name}: ${mineN} ${what} described, ${realN ?? 0} in the database.`);
    };
    same("foreign keys", t.foreignKeys.length, foreignKeys.get(t.name));
    same("check rules", t.checks.length, checks.get(t.name));
    same("policies", t.policies.length, policies.get(t.name));
  }
  return problems;
}
