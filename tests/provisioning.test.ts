import { randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";
import type { Actor } from "@/server/auth";
import { withDb } from "@/server/db";
import { getOnboardingChoices, listHotels, onboardHotel, provisionHotel, startSupport, suspendHotel } from "@/server/hotels";
import { HOTEL_DIR, PLATFORM_DIR, migrationFiles } from "@/server/migrations";
import { admin, createHotel, createSuperUser, inHotel, newEmail, newSchemaName } from "./helpers";

let superUser: Actor;
beforeAll(async () => { superUser = await createSuperUser(); });

const input = (schemaName: string) => ({ hotelName: "Schema Hotel", schemaName, planCode: "pro", owner: { kind: "new" as const, name: "Owner", email: newEmail() } });
const tablesOf = async (schema: string) => (await admin.query("select tablename from pg_tables where schemaname = $1 order by 1", [schema])).rows.map((r) => r.tablename as string);

describe("making a hotel's own schema", () => {
  it("creates the schema named by the super user, with the hotel's 16 tables, and opens the hotel", async () => {
    const schemaName = newSchemaName();
    const made = await onboardHotel(superUser, input(schemaName));
    expect(made).toMatchObject({ ready: true, schemaName });
    expect(await tablesOf(schemaName)).toEqual([
      "booking_guests", "booking_nights", "booking_signatures", "bookings", "bills", "credit_notes", "expense_categories", "expenses", "guests", "id_photos",
      "payments", "room_deductions", "room_status", "room_types", "rooms", "sync_changes",
    ].sort());
    const { rows } = await admin.query("select status, schema_name from hotels where id = $1", [made.hotelId]);
    expect(rows).toEqual([{ status: "active", schema_name: schemaName }]);
    const recorded = await admin.query("select name from schema_migrations where schema_name = $1 order by name", [schemaName]);
    expect(recorded.rows.map((r) => r.name)).toEqual(migrationFiles(HOTEL_DIR).map((f) => f.name));
    expect((await admin.query("select 1 from audit_log where hotel_id = $1 and action = 'hotel.onboarded'", [made.hotelId])).rowCount).toBe(1);
  });

  it("shows the schema in the hotel list", async () => {
    const hotel = await createHotel(superUser, "Listed Schema");
    const listed = (await listHotels(superUser)).find((h) => h.id === hotel.id);
    expect(listed?.schemaName).toBe(hotel.schema);
  });

  it("refuses a name that is not lowercase, is kept by the system, or is taken, and changes nothing", async () => {
    const before = (await admin.query("select count(*)::int as n from hotels where name = 'Schema Hotel'")).rows[0].n;
    await expect(onboardHotel(superUser, input("Mixed_Case"))).rejects.toThrow(/lowercase/);
    await expect(onboardHotel(superUser, input("public"))).rejects.toThrow(/kept for the system/);
    await expect(onboardHotel(superUser, input("hms"))).rejects.toThrow(/kept for the system/);
    await expect(onboardHotel(superUser, input("x; drop schema hms"))).rejects.toThrow();
    const taken = (await createHotel(superUser, "Taken")).schema;
    await expect(onboardHotel(superUser, input(taken))).rejects.toThrow(/already uses that schema name/);
    // A schema that exists for another reason is not taken over either.
    await admin.query("create schema if not exists already_there_for_other_reasons");
    await expect(onboardHotel(superUser, input("already_there_for_other_reasons"))).rejects.toThrow(/already a schema/);
    await admin.query("drop schema already_there_for_other_reasons");
    // None of the refused tries left a hotel behind (other test files make hotels too, so only this test's name is counted).
    expect((await admin.query("select count(*)::int as n from hotels where name = 'Schema Hotel'")).rows[0].n).toBe(before);
  });

  it("is refused to anyone but the super user", async () => {
    const hotel = await createHotel(superUser, "Not Allowed");
    await expect(onboardHotel(await hotel.owner(), input(newSchemaName()))).rejects.toThrow();
  });

  it("keeps a hotel whose schema could not be made as `provisioning`, closed, and can finish it later", async () => {
    const schemaName = newSchemaName();
    const kept = process.env.PROVISIONER_URL;
    process.env.PROVISIONER_URL = "postgres://nobody:nothing@127.0.0.1:1/none"; // nothing listens there
    let made;
    try {
      made = await onboardHotel(superUser, input(schemaName));
    } finally {
      if (kept === undefined) delete process.env.PROVISIONER_URL; else process.env.PROVISIONER_URL = kept;
    }
    expect(made).toMatchObject({ ready: false, schemaName });
    expect((await admin.query("select status from hotels where id = $1", [made.hotelId])).rows[0].status).toBe("provisioning");
    expect(await tablesOf(schemaName)).toEqual([]);
    // The hotel cannot be suspended, or opened for support, or opened by the database itself, until it is set up.
    await expect(suspendHotel(superUser, made.hotelId)).rejects.toThrow(/not set up yet/);
    await expect(startSupport(superUser, made.hotelId, "Checking the new hotel")).rejects.toThrow(/not set up yet/);
    await expect(admin.query("update hotels set status = 'active' where id = $1", [made.hotelId])).rejects.toThrow(/only when its schema has been made/);
    await provisionHotel(superUser, made.hotelId);
    expect((await admin.query("select status from hotels where id = $1", [made.hotelId])).rows[0].status).toBe("active");
    expect((await tablesOf(schemaName)).length).toBe(16);
    await expect(provisionHotel(superUser, made.hotelId)).rejects.toThrow(/already set up/);
  });

  it("offers the plans and owners as before", async () => {
    expect((await getOnboardingChoices(superUser)).plans.length).toBeGreaterThan(0);
  });
});

describe("the walls between hotels' schemas", () => {
  it("never changes a hotel's schema", async () => {
    const hotel = await createHotel(superUser, "Immutable");
    await expect(admin.query("update hotels set schema_name = 'another_name' where id = $1", [hotel.id])).rejects.toThrow(/keeps its schema for good/);
  });

  it("refuses, by its own rule, a row that belongs to another hotel, even from the table's owner", async () => {
    const a = await createHotel(superUser, "Wall A");
    const b = await createHotel(superUser, "Wall B");
    await expect(
      inHotel(a).query("insert into guests (id, hotel_id, name, phone) values ($1, $2, 'x', '1')", [randomUUID(), b.id]),
    ).rejects.toThrow(/guests_own_hotel/);
    await inHotel(a).query("insert into guests (id, hotel_id, name, phone) values ($1, $2, 'ok', '1')", [randomUUID(), a.id]);
  });

  it("puts a hotel's requests in its own schema, and the other hotel's rows stay hidden even when its tables are named in full", async () => {
    const a = await createHotel(superUser, "Path A");
    const b = await createHotel(superUser, "Path B");
    const owner = await a.owner();
    const mine = await withDb({ userId: owner.userId, hotelId: a.id }, async (db) => (await db.execute<{ same: boolean }>(sql`select (to_regclass('rooms') = to_regclass(${a.schema + ".rooms"})) as same`)).rows[0]);
    expect(mine).toEqual({ same: true });
    const rows = await withDb({ userId: owner.userId, hotelId: a.id }, async (db) => (await db.execute(sql.raw(`select * from ${b.schema}.rooms`))).rows);
    expect(rows).toEqual([]); // row-level security, the third wall
  });
});

describe("the migration files", () => {
  it.each([["platform", PLATFORM_DIR], ["hotel", HOTEL_DIR]])("of the %s are numbered one after the other, and recorded with their checksums", async (name, dir) => {
    const files = migrationFiles(dir);
    expect(files.length).toBeGreaterThan(0);
    files.forEach((f, i) => expect(f.name, f.name).toMatch(new RegExp(`^${String(i).padStart(4, "0")}_[a-z0-9_]+$`)));
    const schema = name === "platform" ? "hms" : (await createHotel(superUser, "Checksums")).schema;
    const { rows } = await admin.query("select name, checksum from schema_migrations where schema_name = $1 order by name", [schema]);
    expect(rows).toEqual(files.map((f) => ({ name: f.name, checksum: f.checksum })));
  });

  it("of a hotel name the schema only through the two placeholders", () => {
    for (const file of migrationFiles(HOTEL_DIR)) {
      expect(file.sql, file.name).toContain("__SCHEMA__");
      // Every table of the hotel is written with the schema, never the platform's `hms.` prefix.
      expect(file.sql, file.name).not.toMatch(/\bhms\.(rooms|bookings|guests|bills|payments|expenses|booking_nights|sync_changes)\b/);
    }
  });
});
