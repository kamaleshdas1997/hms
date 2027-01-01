import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Actor } from "@/server/auth";
import { recordAudit } from "@/server/audit";
import { closeDb, countQueries, readTogether, withDb } from "@/server/db";
import { ServerBusyError } from "@/server/errors";
import { admin, createHotel, createSuperUser, type TestHotel } from "./helpers";

let hotel: TestHotel;
let owner: Actor;
beforeAll(async () => {
  hotel = await createHotel(await createSuperUser(), "Drizzle Db Hotel");
  owner = await hotel.owner();
});

const first = async (db: { execute: (q: ReturnType<typeof sql>) => Promise<{ rows: Record<string, unknown>[] }> }, q: ReturnType<typeof sql>) => (await db.execute(q)).rows[0]!;

describe("withDb", () => {
  it("uses the hotel's own schema as the search path, and `hms` when there is no hotel", async () => {
    const mine = await withDb({ userId: owner.userId, hotelId: hotel.id }, (db) => first(db, sql`select current_schema() as s, current_setting('search_path') as p`));
    expect(mine).toEqual({ s: hotel.schema, p: hotel.schema });
    expect(await withDb({}, (db) => first(db, sql`select current_schema() as s`))).toEqual({ s: "hms" });
    // A name without a table in the schema of the hotel is this hotel's table: `rooms` is its own, and the platform is named in full.
    const rooms = await withDb({ userId: owner.userId, hotelId: hotel.id }, (db) => first(db, sql`select (to_regclass('rooms') = to_regclass(${hotel.schema + ".rooms"})) as mine, to_regclass('hms.hotels')::text as h`));
    expect(rooms).toEqual({ mine: true, h: "hms.hotels" });
  });

  it("finds the schema of a hotel from its id, so the request cannot choose another", async () => {
    const other = await createHotel(await createSuperUser(), "Other Schema Hotel");
    const seen = await withDb({ userId: owner.userId, hotelId: other.id }, (db) => first(db, sql`select current_schema() as s`));
    expect(seen).toEqual({ s: other.schema }); // the other hotel's schema, and the person is not a member: row-level security shows nothing
    const rows = await withDb({ userId: owner.userId, hotelId: other.id }, async (db) => (await db.execute(sql`select id from rooms`)).rows);
    expect(rows).toEqual([]);
  });

  it("sets the user, hotel and support values for one transaction only", async () => {
    const scope = { userId: owner.userId, hotelId: hotel.id, support: true };
    expect(await withDb(scope, (db) => first(db, sql`select current_setting('app.user_id') as u, current_setting('app.hotel_id') as h, current_setting('app.support') as s`)))
      .toEqual({ u: owner.userId, h: hotel.id, s: "on" });
    // The next transaction, which may get the same connection from the pooler, starts with none of it.
    expect(await withDb({}, (db) => first(db, sql`select current_setting('app.user_id', true) as u, current_setting('app.hotel_id', true) as h`))).toEqual({ u: "", h: "" });
  });

  it("acts for the person: row-level security shows the hotel's own row and no other", async () => {
    const rows = await withDb({ userId: owner.userId, hotelId: hotel.id }, async (db) => (await db.execute(sql`select id from hms.hotels`)).rows);
    expect(rows).toEqual([{ id: hotel.id }]);
    expect((await withDb({}, async (db) => (await db.execute(sql`select id from hms.hotels`)).rows))).toEqual([]);
  });

  it("refuses to start with a login that can skip row-level security", async () => {
    const appUrl = process.env.DATABASE_URL;
    await closeDb();
    process.env.DATABASE_URL = process.env.DIRECT_URL;
    try {
      await expect(withDb({}, async () => null)).rejects.toThrow("skip row-level security");
    } finally {
      process.env.DATABASE_URL = appUrl;
      await closeDb();
    }
  });

  it("ends a statement that runs too long, and tells the person the server was slow", async () => {
    await expect(withDb({}, (db) => db.execute(sql`select pg_sleep(3)`), { timeoutMs: 500 })).rejects.toBeInstanceOf(ServerBusyError);
  });

  it("tries a read again after a dropped connection, and never tries a write again", async () => {
    let reads = 0;
    expect(await withDb({}, async () => { if (++reads === 1) throw new Error("Connection terminated unexpectedly"); return "read"; }, { retry: true })).toBe("read");
    expect(reads).toBe(2);
    let writes = 0;
    await expect(withDb({}, async () => { writes++; throw new Error("Connection terminated unexpectedly"); })).rejects.toBeInstanceOf(ServerBusyError);
    expect(writes).toBe(1);
  });

  it("keeps no value in the error of a statement that fails", async () => {
    const key = `SECRET-GUEST-${Date.now()}`;
    // Postgres says: invalid input syntax for type integer: "SECRET-GUEST-…". Drizzle's own message holds the SQL and the values as well.
    const error = await withDb({}, (db) => db.execute(sql`select ${key}::int`)).catch((e: Error) => e);
    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).not.toMatch(new RegExp(`${key}|Failed query|params|select`));
    expect((error as Error & { code?: string }).code).toBe("22P02");
  });
});

describe("readTogether", () => {
  const scope = () => ({ userId: owner.userId, hotelId: hotel.id });
  const tx = () => withDb(scope(), (db) => first(db, sql`select txid_current()::text as id`));

  it("makes every read of the same person and hotel inside it use one transaction", async () => {
    const [a, b] = await readTogether(scope(), async () => [await tx(), await tx()]);
    expect(a.id).toBe(b.id);
  });

  it("runs reads asked for at the same moment one after the other, on that one transaction", async () => {
    const [a, b] = await readTogether(scope(), () => Promise.all([tx(), tx()]));
    expect(a.id).toBe(b.id);
  });

  it("leaves calls outside it, and calls for someone else inside it, in their own transactions", async () => {
    const [x, y] = await Promise.all([tx(), tx()]);
    expect(x.id).not.toBe(y.id);
    const inside = await readTogether(scope(), async () => ({ mine: await tx(), other: await withDb({}, (db) => first(db, sql`select txid_current()::text as id`)) }));
    expect(inside.mine.id).not.toBe(inside.other.id);
  });
});

describe("countQueries", () => {
  it("counts the queries of a Drizzle transaction, so that a list can be shown to cost the same for one row as for many", async () => {
    const few = await countQueries(() => withDb({}, async (db) => { await db.execute(sql`select 1`); }));
    const many = await countQueries(() => withDb({}, async (db) => { await db.execute(sql`select * from generate_series(1, 500)`); }));
    expect(few.queries).toBeGreaterThan(0);
    expect(many.queries).toBe(few.queries);
    const two = await countQueries(() => withDb({}, async (db) => { await db.execute(sql`select 1`); await db.execute(sql`select 2`); }));
    expect(two.queries).toBe(few.queries + 1);
  });
});

describe("the audit log", () => {
  it("is written in the same transaction as the change", async () => {
    const scope = { userId: owner.userId, hotelId: hotel.id };
    await withDb(scope, (db) => recordAudit(db, { actorId: owner.userId, hotelId: hotel.id, action: "test.first", entityType: "test", entityId: "a", after: { token: "secret", note: "kept" } }));
    await withDb(scope, (db) => recordAudit(db, { actorId: owner.userId, hotelId: hotel.id, action: "test.second", entityType: "test", entityId: "b" }));
    const { rows } = await admin.query("select action, entity_id, after from hms.audit_log where hotel_id = $1 and action in ('test.first', 'test.second') order by action", [hotel.id]);
    expect(rows.map((r) => r.action)).toEqual(["test.first", "test.second"]);
    expect(rows[0].after).toEqual({ token: "[hidden]", note: "kept" }); // a secret never reaches the log
  });

  it("is rolled back with the change when the transaction fails", async () => {
    await expect(withDb({ userId: owner.userId, hotelId: hotel.id }, async (db) => {
      await recordAudit(db, { actorId: owner.userId, hotelId: hotel.id, action: "test.rolled_back", entityType: "test" });
      throw new Error("the change failed");
    })).rejects.toThrow("the change failed");
    expect((await admin.query("select 1 from hms.audit_log where action = 'test.rolled_back'")).rowCount).toBe(0);
  });
});

afterAll(async () => { await closeDb(); await closeDb(); });
