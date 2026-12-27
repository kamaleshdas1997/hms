import { beforeAll, describe, expect, it } from "vitest";
import type { Actor } from "@/server/auth";
import { addBracket, addRate, listBrackets, setRetired, setRule } from "@/server/gst";
import { countQueries, withDb } from "@/server/db";
import { admin, createHotel, createSuperUser, type TestHotel } from "../helpers";

// These change the GST brackets every hotel reads, so they run on a database of their own.
let superUser: Actor;
let hotel: TestHotel;
beforeAll(async () => {
  superUser = await createSuperUser();
  hotel = await createHotel(superUser, "GST Hotel");
});

describe("GST brackets", () => {
  const today = new Date().toISOString().slice(0, 10);
  const later = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);

  it("start as 0%, 5% and 18%, with the rule 5% up to ₹7,500 and 18% above", async () => {
    const { brackets, rule } = await listBrackets(await hotel.owner()); // everyone logged in reads them
    expect(brackets.map((b) => [b.name, b.rates[0]!.rateBp])).toEqual([["0%", 0], ["5%", 500], ["18%", 1800]]);
    expect(rule.thresholdPaise).toBe(750_000);
    expect(brackets.find((b) => b.id === rule.belowBracketId)!.name).toBe("5%");
    expect(brackets.find((b) => b.id === rule.aboveBracketId)!.name).toBe("18%");
  });

  it("is for the super user only, in the app and in the database", async () => {
    const owner = await hotel.owner();
    await expect(addBracket(owner, { name: "12%", rateBp: 1200, effectiveFrom: later(1) })).rejects.toThrow("permission");
    await expect(setRetired(owner, "x", true)).rejects.toThrow("permission");
    const insert = withDb({ userId: owner.userId, hotelId: hotel.id }, (db) => db.$executeRaw`insert into hms.gst_brackets (id, name) values (gen_random_uuid(), 'sneaky')`);
    await expect(insert).rejects.toThrow(/row-level security/);
    await expect(withDb({ userId: owner.userId }, (db) => db.$executeRaw`delete from hms.gst_brackets`)).rejects.toThrow(/permission denied/);
    await expect(withDb({ userId: superUser.userId }, (db) => db.$executeRaw`delete from hms.gst_rates`)).rejects.toThrow(/permission denied/);
    await expect(withDb({ userId: superUser.userId }, (db) => db.$executeRaw`update hms.gst_rates set rate_bp = 1`)).rejects.toThrow(/permission denied/);
  });

  it("changes a rate by adding one with a start date, and keeps the old one", async () => {
    const name = `T${Date.now() % 100000}`;
    await addBracket(superUser, { name, rateBp: 1200, effectiveFrom: later(1) });
    const { brackets } = await listBrackets(superUser);
    const bracket = brackets.find((b) => b.name === name)!;
    // The brackets are cached, and each edit clears the cache: this read costs no query, the one after the edit below does show the edit.
    expect((await countQueries(() => listBrackets(superUser))).queries).toBe(0);
    await expect(addRate(superUser, { bracketId: bracket.id, rateBp: 1300, effectiveFrom: later(1) })).rejects.toThrow("must start after");
    await expect(addRate(superUser, { bracketId: bracket.id, rateBp: 1300, effectiveFrom: "2020-01-01" })).rejects.toThrow("in the past");
    await expect(addRate(superUser, { bracketId: bracket.id, rateBp: 20_000, effectiveFrom: later(5) })).rejects.toThrow("between 0% and 100%");
    await addRate(superUser, { bracketId: bracket.id, rateBp: 1300, effectiveFrom: later(30) });
    const after = (await listBrackets(superUser)).brackets.find((b) => b.id === bracket.id)!;
    expect(after.rates.map((r) => r.rateBp)).toEqual([1200, 1300]);
    const audit = await admin.query("select 1 from audit_log where action in ('gst.bracket_added','gst.rate_added') and entity_id = $1", [bracket.id]);
    expect(audit.rowCount).toBe(2);
    await expect(addBracket(superUser, { name, rateBp: 100, effectiveFrom: later(1) })).rejects.toThrow("already a bracket");
    void today;
  });

  it("retires a bracket instead of erasing it, but not one the rule uses", async () => {
    const { brackets, rule } = await listBrackets(superUser);
    await expect(setRetired(superUser, rule.belowBracketId, true)).rejects.toThrow("rule uses");
    const spare = brackets.find((b) => b.name.startsWith("T"))!;
    await setRetired(superUser, spare.id, true);
    expect((await listBrackets(superUser)).brackets.find((b) => b.id === spare.id)).toMatchObject({ retired: true });
    await expect(addRate(superUser, { bracketId: spare.id, rateBp: 100, effectiveFrom: later(90) })).rejects.toThrow("retired");
    await expect(setRule(superUser, { ...rule, belowBracketId: spare.id })).rejects.toThrow("retired");
    await setRetired(superUser, spare.id, false);
    expect((await listBrackets(superUser)).brackets.find((b) => b.id === spare.id)!.retired).toBe(false);
  });
});
