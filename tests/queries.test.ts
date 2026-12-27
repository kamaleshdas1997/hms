import { execFileSync } from "node:child_process";
import { beforeAll, describe, expect, it } from "vitest";
import type { Actor } from "@/server/auth";
import { clearCache, cached } from "@/server/cache";
import { countQueries, withDb } from "@/server/db";
import { addRate, listBrackets } from "@/server/gst";
import { listHotels } from "@/server/hotels";
import { listPlanOverview, listPlans, updatePlan } from "@/server/plans";
import { copyDeductions, createRoomType, createRooms, addDeduction, listRooms } from "@/server/rooms";
import { createHotel, createSuperUser, type TestHotel } from "./helpers";

// The N+1 rule (CLAUDE.md): a list costs the same number of queries however long it is. Each test runs the same work for a
// few rows and for many, and the counts must be equal.

let superUser: Actor;
let hotel: TestHotel;
let owner: Actor;
let bracket = "";
let type = "";
let serial = 0;
const room = () => ({ number: `Q${++serial}`, roomTypeId: type, pricePaise: 200_000, gstBracketId: bracket });

beforeAll(async () => {
  superUser = await createSuperUser();
  hotel = await createHotel(superUser, "Queries Hotel");
  owner = await hotel.owner();
  bracket = (await listBrackets(owner)).rule.belowBracketId;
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
  it("serves shared settings without asking the database again, and an edit shows at once", async () => {
    clearCache();
    await listBrackets(owner);
    const again = await countQueries(() => listBrackets(owner));
    expect(again.queries).toBe(0);
    const plans = await listPlans(superUser);
    expect((await countQueries(() => listPlans(superUser))).queries).toBe(0);
    const starter = plans.find((p) => p.code === "starter")!;
    await updatePlan(superUser, { ...starter, name: "Starter Renamed" });
    expect((await listPlans(superUser)).find((p) => p.code === "starter")!.name).toBe("Starter Renamed");
    await updatePlan(superUser, starter);
    const before = (await listBrackets(owner)).brackets.length;
    await addRate(superUser, { bracketId: bracket, rateBp: 600, effectiveFrom: "2999-01-01" });
    expect((await listBrackets(owner)).brackets.find((b) => b.id === bracket)!.rates.length).toBeGreaterThan(1);
    expect((await listBrackets(owner)).brackets.length).toBe(before);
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
    // gst.ts: brackets. plans.ts: the plans' own terms. Adding a file here needs the reasoning in cache.ts again.
    expect(users).toEqual(["src/server/gst.ts", "src/server/plans.ts"]);
  });

  it("loads with no person and no hotel, so hotel data cannot get into it", async () => {
    // The loaders run with no person and no hotel, so they can only return what is true for everyone.
    const seen = await withDb({}, (db) => db.$queryRaw<{ n: number }[]>`select count(*)::int as n from hms.rooms`);
    expect(seen[0]!.n).toBe(0);
  });
});
