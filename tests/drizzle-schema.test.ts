import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { describe, expect, it } from "vitest";
import { hotelDataVersions, hotels, plans } from "@/server/schema";
import { describedTables, schemaDifferences } from "./drizzle-compare";
import { admin, createHotel, createSuperUser, newSchemaName } from "./helpers";

describe("the Drizzle description of the database", () => {
  it("is the same as the database: tables, columns, types, foreign keys, check rules and policies", async () => {
    const hotel = await createHotel(await createSuperUser(), "Schema Compare Hotel");
    expect(await schemaDifferences((sql) => admin.query(sql), hotel.schema)).toEqual([]);
  });

  it("has 25 tables of the hms schema and 16 of a hotel", () => {
    const tables = describedTables();
    expect(tables.filter((t) => t.schema === "hms")).toHaveLength(25);
    expect(tables.filter((t) => t.schema === undefined)).toHaveLength(16);
    expect(tables).toHaveLength(41);
  });

  it("reads a day as text, a time as a Date and a large number as a number", () => {
    const kinds = new Set<string>();
    for (const table of describedTables()) {
      for (const column of table.columns) {
        const sql = column.getSQLType();
        if (sql === "date") expect(column.dataType, `${table.name}.${column.name}`).toBe("string"); // converted in one place, never by the driver
        if (sql.startsWith("timestamp")) expect(column.dataType, `${table.name}.${column.name}`).toBe("date");
        if (sql === "bigint") expect(column.dataType, `${table.name}.${column.name}`).toBe("number");
        kinds.add(sql.replace(/\s*\(\d+\)/, ""));
      }
    }
    expect([...kinds]).toEqual(expect.arrayContaining(["date", "timestamp with time zone", "bigint", "jsonb", "text[]", "uuid"]));
  });

  it("reads real rows the way the app expects", async () => {
    const db = drizzle(admin);
    const id = randomUUID();
    await admin.query("insert into hms.hotels (id, name, schema_name) values ($1, 'Drizzle Hotel', $2)", [id, newSchemaName()]);
    await admin.query("insert into hms.hotel_data_versions (hotel_id, version) values ($1, 9007199254) on conflict (hotel_id) do update set version = 9007199254", [id]);

    const [hotel] = await db.select().from(hotels).where(eq(hotels.id, id));
    expect(hotel!.name).toBe("Drizzle Hotel");
    expect(hotel!.createdAt).toBeInstanceOf(Date); // a time is a Date
    expect(Math.abs(hotel!.createdAt.getTime() - Date.now())).toBeLessThan(60_000);

    const [version] = await db.select().from(hotelDataVersions).where(eq(hotelDataVersions.hotelId, id));
    expect(version!.version).toBe(9_007_199_254); // beyond 32 bits, still a number

    const [plan] = await db.select().from(plans).where(eq(plans.code, "pro"));
    expect(Array.isArray(plan!.features)).toBe(true); // a list of text
  });
});
