import { AsyncLocalStorage } from "node:async_hooks";
import { ServerBusyError, isTransientDbError, withoutValues } from "./errors";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient, type Prisma } from "@/generated/prisma/client";
import { env } from "./env";

/**
 * Prisma's create() and update() read the row back, which row-level security can
 * refuse for a row the person may add but not see. Use createMany() and
 * updateMany(), which do not.
 */
export type Db = Prisma.TransactionClient;

/** Who a transaction acts for. Row-level security reads both values. */
export interface DbScope {
  userId?: string | null;
  hotelId?: string | null;
  /** A super user is in a hotel for support. The database then treats them as its owner. */
  support?: boolean;
}

const globals = globalThis as { hmsPrisma?: Promise<PrismaClient>; hmsQueries?: number };

/** How many queries `work` sends to the database, for tests that keep a list from costing a query per row. Not for use while other work runs. */
export async function countQueries<T>(work: () => Promise<T>): Promise<{ result: T; queries: number }> {
  const before = globals.hmsQueries ?? 0;
  const result = await work();
  return { result, queries: (globals.hmsQueries ?? 0) - before };
}

/**
 * How many database connections one running copy of the app may hold. Vercel can run many copies at once and the pooler allows only a
 * limited number in all, so a copy takes few. DB_POOL_MAX changes it. The tests send many requests at once and take more.
 */
export const poolMax = (): number => Number(process.env.DB_POOL_MAX) || (process.env.NODE_ENV === "test" ? 10 : 3);

async function connect(): Promise<PrismaClient> {
  const prisma = new PrismaClient({
    adapter: new PrismaPg({
      connectionString: env("DATABASE_URL"),
      // The database is reached through a pooler that drops idle connections and may be far away. Wait longer for a new
      // connection, and drop idle ones early so that a dead one is not handed out.
      connectionTimeoutMillis: 15_000,
      idleTimeoutMillis: 10_000,
      keepAlive: true,
      max: poolMax(),
    }),
    log: [{ emit: "event", level: "query" }],
  });
  prisma.$on("query", () => { globals.hmsQueries = (globals.hmsQueries ?? 0) + 1; });
  try {
    const [login] = await prisma.$queryRaw<{ unsafe: boolean }[]>`
      select r.rolsuper or r.rolbypassrls or exists (
        select 1 from pg_class c
        where c.relrowsecurity and c.relnamespace = 'hms'::regnamespace
          and pg_has_role(current_user, c.relowner, 'member')
      ) as unsafe
      from pg_roles r where r.rolname = current_user`;
    if (login?.unsafe !== false) {
      throw new Error(
        "DATABASE_URL uses a login that can skip row-level security, so hotels would not be " +
          "kept apart. Use the login that `npm run db:app-login` creates.",
      );
    }
    return prisma;
  } catch (error) {
    await prisma.$disconnect();
    throw error;
  }
}

function getPrisma(): Promise<PrismaClient> {
  globals.hmsPrisma ??= connect().catch((error) => {
    globals.hmsPrisma = undefined; // try again on the next request
    throw error;
  });
  return globals.hmsPrisma;
}

/**
 * The open transaction of readTogether. A transaction has one connection, and the driver (pg) must not be given a second
 * query while one is running, so calls that join it wait their turn in `shared.tail`. `holding` is true inside a call that
 * has its turn: a call it makes in turn runs at once instead of waiting for itself.
 */
type Together = { db: Db; scope: DbScope; shared: { tail: Promise<unknown> }; holding: boolean };
const together = new AsyncLocalStorage<Together>();
const sameScope = (a: DbScope, b: DbScope) =>
  (a.userId ?? "") === (b.userId ?? "") && (a.hotelId ?? "") === (b.hotelId ?? "") && Boolean(a.support) === Boolean(b.support);

/**
 * Runs several reads in ONE transaction. Every function that reads with `withDb` for the same person and hotel inside `work`
 * joins it, so a page that needs rooms, room types, the profile and more costs one connection and one begin and commit
 * instead of one each. For reading only: it is tried again from the start after a timeout, and a refused query would end all
 * of it. Do not write inside it. Reads that are asked for at the same moment (Promise.all) run one after the other, because
 * one connection can only do one thing at a time.
 */
export function readTogether<T>(scope: DbScope, work: () => Promise<T>, options?: { timeoutMs?: number }): Promise<T> {
  return withDb(scope, (db) => together.run({ db, scope, shared: { tail: Promise.resolve() }, holding: false }, work), { retry: true, timeoutMs: options?.timeoutMs });
}

/** Prisma waits this long for a connection and lets a transaction run this long. Its own limits (2 and 5 seconds) are too short for a database that is far away. */
const MAX_WAIT_MS = 15_000;
const TRANSACTION_MS = 20_000;

/** Turns a database error into one that is safe to show or log: a timeout becomes ServerBusyError, anything else loses its values. */
function translate(error: unknown): unknown {
  return isTransientDbError(error) ? new ServerBusyError() : withoutValues(error);
}

/**
 * Runs `work` in one transaction that acts for the given user and hotel.
 *
 * `retry` runs it once more, after a short wait, when the database timed out or dropped the connection. Only use it for work
 * that gives the same result when it runs twice, such as reading. A write that timed out may have gone through.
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
  const attempt = async () => {
    const prisma = await getPrisma();
    return prisma.$transaction(async (db) => {
      // "true" keeps the values inside this transaction, which the pooler needs.
      await db.$queryRaw`select set_config('app.user_id', ${scope.userId ?? ""}, true),
                                set_config('app.hotel_id', ${scope.hotelId ?? ""}, true),
                                set_config('app.support', ${scope.support ? "on" : ""}, true)`;
      return work(db);
    }, { maxWait: MAX_WAIT_MS, timeout: options?.timeoutMs ?? TRANSACTION_MS });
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
  const prisma = globals.hmsPrisma;
  globals.hmsPrisma = undefined;
  await (await prisma)?.$disconnect();
}
