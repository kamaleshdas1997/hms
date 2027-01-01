import { execFileSync } from "node:child_process";
import { beforeAll, describe, expect, it } from "vitest";
import { scopeOf, type Actor } from "@/server/auth";
import { clearCache, cached } from "@/server/cache";
import { sql } from "drizzle-orm";
import { countQueries, readTogether, withDb } from "@/server/db";
import { listHotels } from "@/server/hotels";
import { listPlanOverview, listPlans } from "@/server/plans";
import { copyDeductions, createRoomType, createRooms, addDeduction, listRooms } from "@/server/rooms";
import { createHotel, createSuperUser, type TestHotel } from "./helpers";

// The N+1 rule (CLAUDE.md): a list costs the same number of queries however long it is. Each test runs the same work for a
// few rows and for many, and the counts must be equal.

let superUser: Actor;
let hotel: TestHotel;
let owner: Actor;
let type = "";
let serial = 0;
const room = () => ({ number: `Q${++serial}`, roomTypeId: type, pricePaise: 200_000, gstRateBp: 500 });

beforeAll(async () => {
  superUser = await createSuperUser();
  hotel = await createHotel(superUser, "Queries Hotel");
  owner = await hotel.owner();
  type = await createRoomType(owner, { name: "Standard" });
});

describe("the N+1 rule", () => {
  it("adding rooms costs the same for 2 rooms as for 40", async () => {
    const few = await countQueries(() => createRooms(owner, Array.from({ length: 2 }, room)));
    const many = await countQueries(() => createRooms(owner, Array.from({ length: 40 }, room)));
    expect(many.queries).toBe(few.queries);
  });

  it("copying deductions costs the same to 2 rooms as to 30", async () => {
    const ids = await createRooms(owner, Array.from({ length: 31 }, room));
    await addDeduction(owner, ids[0]!, { name: "Commission", kind: "percent", value: 1000 });
    const few = await countQueries(() => copyDeductions(owner, ids[0]!, ids.slice(1, 3)));
    const many = await countQueries(() => copyDeductions(owner, ids[0]!, ids.slice(3)));
    expect(many.queries).toBe(few.queries);
    const rooms = await listRooms(owner);
    expect(rooms.filter((r) => ids.slice(1).includes(r.id)).every((r) => r.deductions.length === 1)).toBe(true);
  });

  it("the plans page costs the same for 2 hotels as for 6, and shows each hotel's own plan and history", async () => {
    const some = (await listHotels(superUser)).map((h) => h.id);
    const first = await countQueries(() => listPlanOverview(superUser, some.slice(0, 1)));
    for (let i = 0; i < 4; i++) await createHotel(superUser, `Queries Extra ${i}`);
    const all = (await listHotels(superUser)).map((h) => h.id);
    const more = await countQueries(() => listPlanOverview(superUser, all));
    expect(more.queries).toBe(first.queries);
    for (const id of all) {
      const row = more.result.get(id)!;
      expect(row.subscription?.hotelId).toBe(id);
      expect(row.history.map((h) => h.note)).toContain("Hotel onboarded");
    }
  });
});

describe("the cache", () => {
  it("serves shared settings without asking the database again", async () => {
    clearCache();
    const plans = await listPlans(superUser);
    expect((await countQueries(() => listPlans(superUser))).queries).toBe(0);
    expect(plans.length).toBeGreaterThan(0);
  });

  it("hands out copies, so one caller cannot change what the next one gets", async () => {
    clearCache();
    const a = await cached("copy", async () => ({ n: 1 }));
    a.n = 99;
    expect(await cached("copy", async () => ({ n: 2 }))).toEqual({ n: 1 });
    clearCache();
  });

  it("is used only for data that is the same for every hotel", () => {
    const users = execFileSync("grep", ["-rlE", "\\bcached\\(|server/cache", "src"], { encoding: "utf8" }).trim().split("\n").sort();
    // plans.ts: the plans' own terms. Adding a file here needs the reasoning in cache.ts again.
    expect(users).toEqual(["src/server/plans.ts"]);
  });

  it("loads with no person and no hotel, so hotel data cannot get into it", async () => {
    // The loaders run with no person and no hotel, so they can only return what is true for everyone.
    // With no hotel the search path is `hms`, where no hotel table exists: hotel data cannot even be named.
    await expect(withDb({}, (db) => db.execute(sql`select count(*)::int as n from rooms`))).rejects.toThrow(/does not exist/);
  });
});

describe("reads that share a transaction", () => {
  const txid = (scope: Parameters<typeof withDb>[0]) => withDb(scope, async (db) => (await db.execute<{ id: string }>(sql`select txid_current()::text as id`)).rows[0]!.id);

  it("run in one transaction, however many functions ask", async () => {
    const scope = scopeOf(owner);
    const apart = [await txid(scope), await txid(scope)];
    expect(apart[0]).not.toBe(apart[1]);
    const [a, b, c] = await readTogether(scope, () => Promise.all([txid(scope), txid(scope), txid(scope)]));
    expect(new Set([a, b, c]).size).toBe(1);
  });

  it("are not joined by work for another person or hotel", async () => {
    const [inside, other] = await readTogether(scopeOf(owner), () => Promise.all([txid(scopeOf(owner)), txid({})]));
    expect(inside).not.toBe(other);
  });

  it("make a page's rooms, types and statuses cost the same however many rooms there are", async () => {
    const few = await countQueries(() => readTogether(scopeOf(owner), () => Promise.all([listRooms(owner), listRooms(owner)])));
    await createRooms(owner, Array.from({ length: 20 }, room));
    const many = await countQueries(() => readTogether(scopeOf(owner), () => Promise.all([listRooms(owner), listRooms(owner)])));
    expect(many.queries).toBe(few.queries);
  });
});
