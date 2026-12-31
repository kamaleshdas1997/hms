import { readdirSync, readFileSync } from "node:fs";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Actor } from "@/server/auth";
import { recordAudit } from "@/server/audit";
import { closeDb, countQueries, withDb } from "@/server/db";
import { closeDrizzleDb, readTogetherDrizzle, withDrizzleDb } from "@/server/db-drizzle";
import { ServerBusyError } from "@/server/errors";
import { admin, createHotel, createSuperUser, type TestHotel } from "./helpers";

let hotel: TestHotel;
let owner: Actor;
beforeAll(async () => {
  hotel = await createHotel(await createSuperUser(), "Drizzle Db Hotel");
  owner = await hotel.owner();
});

const first = async (db: { execute: (q: ReturnType<typeof sql>) => Promise<{ rows: Record<string, unknown>[] }> }, q: ReturnType<typeof sql>) => (await db.execute(q)).rows[0]!;

describe("withDrizzleDb", () => {
  it("sets the user, hotel and support values for one transaction only", async () => {
    const scope = { userId: owner.userId, hotelId: hotel.id, support: true };
    expect(await withDrizzleDb(scope, (db) => first(db, sql`select current_setting('app.user_id') as u, current_setting('app.hotel_id') as h, current_setting('app.support') as s`)))
      .toEqual({ u: owner.userId, h: hotel.id, s: "on" });
    // The next transaction, which may get the same connection from the pooler, starts with none of it.
    expect(await withDrizzleDb({}, (db) => first(db, sql`select current_setting('app.user_id', true) as u, current_setting('app.hotel_id', true) as h`))).toEqual({ u: "", h: "" });
  });

  it("acts for the person: row-level security shows the hotel's own row and no other", async () => {
    const rows = await withDrizzleDb({ userId: owner.userId, hotelId: hotel.id }, async (db) => (await db.execute(sql`select id from hms.hotels`)).rows);
    expect(rows).toEqual([{ id: hotel.id }]);
    expect((await withDrizzleDb({}, async (db) => (await db.execute(sql`select id from hms.hotels`)).rows))).toEqual([]);
  });

  it("refuses to start with a login that can skip row-level security", async () => {
    const appUrl = process.env.DATABASE_URL;
    await closeDrizzleDb();
    process.env.DATABASE_URL = process.env.DIRECT_URL;
    try {
      await expect(withDrizzleDb({}, async () => null)).rejects.toThrow("skip row-level security");
    } finally {
      process.env.DATABASE_URL = appUrl;
      await closeDrizzleDb();
    }
  });

  it("ends a statement that runs too long, and tells the person the server was slow", async () => {
    await expect(withDrizzleDb({}, (db) => db.execute(sql`select pg_sleep(3)`), { timeoutMs: 500 })).rejects.toBeInstanceOf(ServerBusyError);
  });

  it("tries a read again after a dropped connection, and never tries a write again", async () => {
    let reads = 0;
    expect(await withDrizzleDb({}, async () => { if (++reads === 1) throw new Error("Connection terminated unexpectedly"); return "read"; }, { retry: true })).toBe("read");
    expect(reads).toBe(2);
    let writes = 0;
    await expect(withDrizzleDb({}, async () => { writes++; throw new Error("Connection terminated unexpectedly"); })).rejects.toBeInstanceOf(ServerBusyError);
    expect(writes).toBe(1);
  });

  it("keeps no value in the error of a refused statement", async () => {
    const key = `SECRET-GUEST-${Date.now()}`;
    const at = new Date("2027-01-01T00:00:00Z");
    const insert = (db: Parameters<Parameters<typeof withDrizzleDb>[1]>[0]) => db.execute(sql`insert into hms.rate_limits (key, window_start, count) values (${key}, ${at}, 1)`);
    await withDrizzleDb({}, insert); // the first one is saved
    // The second breaks the primary key. The driver's detail would say Key (key, window_start)=(SECRET-GUEST-…), and Drizzle's message holds the SQL and the values.
    const error = await withDrizzleDb({}, insert).catch((e: Error) => e);
    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).not.toMatch(new RegExp(`${key}|Failed query|params`));
  });
});

describe("readTogetherDrizzle", () => {
  const scope = () => ({ userId: owner.userId, hotelId: hotel.id });
  const tx = () => withDrizzleDb(scope(), (db) => first(db, sql`select txid_current()::text as id`));

  it("makes every read of the same person and hotel inside it use one transaction", async () => {
    const [a, b] = await readTogetherDrizzle(scope(), async () => [await tx(), await tx()]);
    expect(a.id).toBe(b.id);
  });

  it("runs reads asked for at the same moment one after the other, on that one transaction", async () => {
    const [a, b] = await readTogetherDrizzle(scope(), () => Promise.all([tx(), tx()]));
    expect(a.id).toBe(b.id);
  });

  it("leaves calls outside it, and calls for someone else inside it, in their own transactions", async () => {
    const [x, y] = await Promise.all([tx(), tx()]);
    expect(x.id).not.toBe(y.id);
    const inside = await readTogetherDrizzle(scope(), async () => ({ mine: await tx(), other: await withDrizzleDb({}, (db) => first(db, sql`select txid_current()::text as id`)) }));
    expect(inside.mine.id).not.toBe(inside.other.id);
  });
});

describe("countQueries", () => {
  it("counts the queries of a Drizzle transaction, so that a list can be shown to cost the same for one row as for many", async () => {
    const few = await countQueries(() => withDrizzleDb({}, async (db) => { await db.execute(sql`select 1`); }));
    const many = await countQueries(() => withDrizzleDb({}, async (db) => { await db.execute(sql`select * from generate_series(1, 500)`); }));
    expect(few.queries).toBeGreaterThan(0);
    expect(many.queries).toBe(few.queries);
    const two = await countQueries(() => withDrizzleDb({}, async (db) => { await db.execute(sql`select 1`); await db.execute(sql`select 2`); }));
    expect(two.queries).toBe(few.queries + 1);
  });
});

describe("the audit log", () => {
  it("is written in the same transaction as the change, with either client", async () => {
    const scope = { userId: owner.userId, hotelId: hotel.id };
    await withDrizzleDb(scope, (db) => recordAudit(db, { actorId: owner.userId, hotelId: hotel.id, action: "test.drizzle", entityType: "test", entityId: "a", after: { token: "secret", note: "kept" } }));
    await withDb(scope, (db) => recordAudit(db, { actorId: owner.userId, hotelId: hotel.id, action: "test.prisma", entityType: "test", entityId: "b" }));
    const { rows } = await admin.query("select action, entity_id, after from hms.audit_log where hotel_id = $1 and action in ('test.drizzle', 'test.prisma') order by action", [hotel.id]);
    expect(rows.map((r) => r.action)).toEqual(["test.drizzle", "test.prisma"]);
    expect(rows[0].after).toEqual({ token: "[hidden]", note: "kept" }); // a secret never reaches the log
  });

  it("is rolled back with the change when the transaction fails", async () => {
    await expect(withDrizzleDb({ userId: owner.userId, hotelId: hotel.id }, async (db) => {
      await recordAudit(db, { actorId: owner.userId, hotelId: hotel.id, action: "test.rolled_back", entityType: "test" });
      throw new Error("the change failed");
    })).rejects.toThrow("the change failed");
    expect((await admin.query("select 1 from hms.audit_log where action = 'test.rolled_back'")).rowCount).toBe(0);
  });
});

describe("while Prisma and Drizzle both exist", () => {
  it("no file of the app uses both in one place, so that no transaction mixes them", () => {
    // audit.ts only takes either kind of transaction as an argument and opens none; db-drizzle.ts imports a type from db.ts.
    const allowed = new Set(["audit.ts", "db.ts", "db-drizzle.ts"]);
    const both = readdirSync("src/server").filter((f) => f.endsWith(".ts") && !allowed.has(f)).filter((f) => {
      const code = readFileSync(`src/server/${f}`, "utf8");
      return /\bwithDb\b|\breadTogether\b/.test(code) && /\bwithDrizzleDb\b|\breadTogetherDrizzle\b/.test(code);
    });
    expect(both).toEqual([]);
  });
});

afterAll(async () => { await closeDrizzleDb(); await closeDb(); });
