import { AsyncLocalStorage } from "node:async_hooks";
import { sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { env } from "./env";
import { ServerBusyError, isTransientDbError, pgError, withoutValues } from "./errors";
import * as schema from "./schema";

/**
 * Every query of the app goes through here: one transaction that acts for a person and a hotel, with limits, a retry for reads,
 * `readTogether` and a count of queries.
 *
 * Drizzle's insert and update read the row back with `returning`, which row-level security can refuse for a row the person may add but
 * not see. Do not use `returning` where that can happen: an insert or an update without it tells how many rows it changed (`rowCount`).
 */
/** Who a transaction acts for. Row-level security reads both values. */
export interface DbScope {
  userId?: string | null;
  hotelId?: string | null;
  /** A super user is in a hotel for support. The database then treats them as its owner. */
  support?: boolean;
  /**
   * The schema the hotel tables are found in, which is the search path of this transaction. Left out, it is the schema of `hotelId` (looked
   * up once and remembered), and `hms` when there is no hotel. The platform tables are always written as `hms.<table>`.
   */
  schema?: string;
}

/**
 * How many database connections one running copy of the app may hold. Vercel can run many copies at once and the pooler allows only a
 * limited number in all, so a copy takes few. DB_POOL_MAX changes it. The tests send many requests at once and take more.
 */
export const poolMax = (): number => Number(process.env.DB_POOL_MAX) || (process.env.NODE_ENV === "test" ? 10 : 3);

const globals = globalThis as { hmsDb?: Promise<{ pool: Pool; db: Database }>; hmsQueries?: number };

const make = (pool: Pool) =>
  drizzle(pool, {
    schema,
    // Every query sent is counted, together with those of Prisma's `withDb`, so that `countQueries` (db.ts) works for both.
    logger: { logQuery: () => { globals.hmsQueries = (globals.hmsQueries ?? 0) + 1; } },
  });
type Database = ReturnType<typeof make>;
/** What a function gets inside a transaction. */
export type Db = Parameters<Parameters<Database["transaction"]>[0]>[0];

/** Waits this long for a connection, and lets a statement, or a pause inside a transaction, last this long. */
const MAX_WAIT_MS = 15_000;
const TRANSACTION_MS = 20_000;

async function connect(): Promise<{ pool: Pool; db: Database }> {
  // The pooler's own flag for Prisma is not a setting of the Postgres driver.
  const url = new URL(env("DATABASE_URL"));
  url.searchParams.delete("pgbouncer");
  const pool = new Pool({
    connectionString: url.href,
    // The database is reached through a pooler that drops idle connections and may be far away: wait longer for a new connection, and
    // drop idle ones early so that a dead one is not handed out.
    connectionTimeoutMillis: MAX_WAIT_MS,
    idleTimeoutMillis: 10_000,
    keepAlive: true,
    max: poolMax(),
  });
  // An idle connection that the pooler drops is an event on the pool, not a crash.
  pool.on("error", () => {});
  try {
    const { rows } = await pool.query<{ unsafe: boolean }>(`
      select r.rolsuper or r.rolbypassrls or exists (
        select 1 from pg_class c
        where c.relrowsecurity and c.relnamespace = 'hms'::regnamespace
          and pg_has_role(current_user, c.relowner, 'member')
      ) as unsafe
      from pg_roles r where r.rolname = current_user`);
    if (rows[0]?.unsafe !== false) {
      throw new Error(
        "DATABASE_URL uses a login that can skip row-level security, so hotels would not be " +
          "kept apart. Use the login that `npm run db:app-login` creates.",
      );
    }
    return { pool, db: make(pool) };
  } catch (error) {
    await pool.end();
    throw error;
  }
}

function getDatabase(): Promise<{ pool: Pool; db: Database }> {
  globals.hmsDb ??= connect().catch((error) => {
    globals.hmsDb = undefined; // try again on the next request
    throw error;
  });
  return globals.hmsDb;
}

/**
 * The open transaction of readTogether. A transaction has one connection and the driver runs one query at a time, so calls that join it
 * wait their turn in `shared.tail`. `holding` is true inside a call that has its turn: a call it makes in turn runs at once instead of
 * waiting for itself.
 */
type Together = { db: Db; scope: DbScope; shared: { tail: Promise<unknown> }; holding: boolean };
const together = new AsyncLocalStorage<Together>();
const sameScope = (a: DbScope, b: DbScope) =>
  (a.userId ?? "") === (b.userId ?? "") && (a.hotelId ?? "") === (b.hotelId ?? "") && Boolean(a.support) === Boolean(b.support);

/**
 * Runs several reads in ONE transaction: every function that reads with `withDb` for the same person and hotel inside `work`
 * joins it. For reading only: it is tried again from the start after a timeout, and a refused query would end all of it. Do not write
 * inside it.
 */
export function readTogether<T>(scope: DbScope, work: () => Promise<T>, options?: { timeoutMs?: number }): Promise<T> {
  return withDb(scope, (db) => together.run({ db, scope, shared: { tail: Promise.resolve() }, holding: false }, work), { retry: true, timeoutMs: options?.timeoutMs });
}

/** The schema of each hotel, which never changes once made, so it is looked up once for every hotel this copy of the app meets. */
const schemaNames = new Map<string, string>();
async function schemaOfHotel(tx: Db, hotelId: string): Promise<string> {
  const known = schemaNames.get(hotelId);
  if (known) return known;
  const { rows } = await tx.execute<{ name: string | null }>(sql`select hms.hotel_schema(${hotelId}::uuid) as name`);
  const name = rows[0]?.name;
  if (!name) return "hms"; // not a hotel (yet): there are no hotel tables to find
  schemaNames.set(hotelId, name);
  return name;
}

/** A timeout becomes ServerBusyError, anything else loses the values it carried. */
const translate = (error: unknown): unknown => {
  // A deadlock names only process numbers and tables, never values: kept in the log so that it can be understood.
  const driver = pgError(error);
  if (driver?.code === "40P01") console.error(`Deadlock: ${(driver as { detail?: string }).detail ?? driver.message.split("\n")[0]}`);
  return isTransientDbError(error) ? new ServerBusyError() : withoutValues(error);
};

/**
 * Runs `work` in one transaction that acts for the given user and hotel.
 *
 * `retry` runs it once more, after a short wait, when the database timed out or dropped the connection. Only use it for work that gives
 * the same result when it runs twice, such as reading. A write that timed out may have gone through.
 */
export async function withDb<T>(scope: DbScope, work: (db: Db) => Promise<T>, options?: { timeoutMs?: number; retry?: boolean }): Promise<T> {
  // Inside readTogether, work for the same person and hotel joins the transaction that is already open.
  const open = together.getStore();
  if (open && sameScope(open.scope, scope)) {
    if (open.holding) return work(open.db);
    const turn = () => together.run({ ...open, holding: true }, () => work(open.db));
    const done = open.shared.tail.then(turn, turn);
    open.shared.tail = done.catch(() => undefined);
    return done;
  }
  const timeout = options?.timeoutMs ?? TRANSACTION_MS;
  const attempt = async () => {
    const { db } = await getDatabase();
    return db.transaction(async (tx) => {
      const schema = scope.schema ?? (scope.hotelId ? await schemaOfHotel(tx, scope.hotelId) : "hms");
      // "true" keeps the values inside this transaction, which the pooler needs. The two timeouts end a statement, or a pause between
      // statements, that lasts too long.
      await tx.execute(sql`select set_config('app.user_id', ${scope.userId ?? ""}, true),
                                  set_config('app.hotel_id', ${scope.hotelId ?? ""}, true),
                                  set_config('app.support', ${scope.support ? "on" : ""}, true),
                                  set_config('search_path', ${schema}, true),
                                  set_config('statement_timeout', ${String(timeout)}, true),
                                  set_config('idle_in_transaction_session_timeout', ${String(timeout)}, true)`);
      return work(tx);
    });
  };
  try {
    return await attempt();
  } catch (first) {
    if (!options?.retry || !isTransientDbError(first)) throw translate(first);
    await new Promise((resolve) => setTimeout(resolve, 300));
    try {
      return await attempt();
    } catch (second) {
      throw translate(second);
    }
  }
}

export async function closeDb(): Promise<void> {
  const database = globals.hmsDb;
  globals.hmsDb = undefined;
  await (await database)?.pool.end();
}

/** How many queries `work` sends to the database, for tests that keep a list from costing a query per row. Not for use while other work runs. */
export async function countQueries<T>(work: () => Promise<T>): Promise<{ result: T; queries: number }> {
  const before = globals.hmsQueries ?? 0;
  const result = await work();
  return { result, queries: (globals.hmsQueries ?? 0) - before };
}
