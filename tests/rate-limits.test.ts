import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { withDb } from "@/server/db";
import { hashedKey, sharedLimit, tooMany } from "@/server/rate-limit";
import { admin } from "./helpers";

const T0 = new Date("2027-03-10T06:00:10Z");
const key = () => ["test", randomUUID()];

describe("the limit shared by every copy of the app", () => {
  it("lets a caller make its allowance, then says how long to wait, and starts a new window", async () => {
    const who = key();
    const take = (at: Date) => sharedLimit(who, 3, 60, at);
    expect([await take(T0), await take(T0), await take(T0)]).toEqual([null, null, null]);
    expect(await take(new Date("2027-03-10T06:00:20Z"))).toBe(40); // the window ends at 06:01:00
    expect(await take(new Date("2027-03-10T06:00:59Z"))).toBe(1);
    expect(await take(new Date("2027-03-10T06:01:00Z"))).toBeNull(); // the next window
  });

  it("counts every caller on its own", async () => {
    const [a, b] = [key(), key()];
    for (let i = 0; i < 3; i++) await sharedLimit(a, 2, 60, T0);
    expect(await sharedLimit(a, 2, 60, T0)).not.toBeNull();
    expect(await sharedLimit(b, 2, 60, T0)).toBeNull();
  });

  it("counts correctly when many requests arrive at the same moment, as from several copies of the app", async () => {
    const who = key();
    const answers = await Promise.all(Array.from({ length: 20 }, () => sharedLimit(who, 5, 60, T0)));
    expect(answers.filter((a) => a === null)).toHaveLength(5);
  });

  it("stores only a hash, never the address or the person", async () => {
    const who = ["auth", "203.0.113.77"];
    await sharedLimit(who, 5, 60, T0);
    const { rows } = await admin.query("select key from rate_limits where key = $1", [hashedKey(who)]);
    expect(rows).toHaveLength(1);
    expect((await admin.query("select 1 from rate_limits where key like '%203.0.113.77%'")).rowCount).toBe(0);
    expect(hashedKey(who)).toMatch(/^[0-9a-f]{64}$/);
  });

  it("is not open to the app's own login except through the function", async () => {
    await expect(withDb({}, (db) => db.execute(sql`select * from hms.rate_limits`))).rejects.toThrow(/permission denied/);
    await expect(withDb({}, (db) => db.execute(sql`delete from hms.rate_limits`))).rejects.toThrow(/permission denied/);
  });

  it("lets people work when the database cannot count", async () => {
    // A key that cannot be hashed into the function's arguments is not possible, so make the call itself fail.
    expect(await sharedLimit(key(), 0, 60, T0)).toBeNull(); // the function refuses a limit of 0: the app does not block on it
  });

  it("answers over-limit callers with the time to wait", async () => {
    const reply = tooMany(17);
    expect(reply.status).toBe(429);
    expect(reply.headers.get("Retry-After")).toBe("17");
    expect(await reply.json()).toMatchObject({ code: "rate_limited" });
  });
});
