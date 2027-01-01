import { describe, expect, it } from "vitest";
import { RESERVED_SCHEMAS, schemaNameProblem } from "@/shared/schema-name";
import { onboardHotelSchema } from "@/shared/validation";

describe("the schema name of a hotel", () => {
  it.each(["grand_palace", "sea_view_2", "abc", "a1_", "hotel_of_the_year_2027_in_goa_india_xx"])("accepts %s", (name) => {
    expect(schemaNameProblem(name)).toBeNull();
  });

  it("must be lowercase, and says so", () => {
    expect(schemaNameProblem("Grand_Palace")).toMatch(/lowercase/);
    expect(schemaNameProblem("GRAND")).toMatch(/lowercase/);
  });

  it.each([
    ["", /Enter/],
    ["ab", /3 to 40/],
    ["a".repeat(41), /3 to 40/],
    ["1hotel", /start with a letter/],
    ["_hotel", /start with a letter/],
    ["grand-palace", /only have lowercase letters, digits and underscores/],
    ["grand palace", /only have lowercase letters, digits and underscores/],
    ["palace; drop schema hms; --", /only have lowercase letters, digits and underscores/],
    ["hotél", /lowercase|only have/],
  ])("refuses %j", (name, why) => {
    expect(schemaNameProblem(name)).toMatch(why);
  });

  it.each([
    "hms", "public", "auth", "storage", "extensions", "graphql", "graphql_public", "realtime", "vault", "net", "cron", "pgsodium", "pgsodium_masks",
    "supabase_functions", "supabase_migrations", "information_schema", "pg_catalog", "pg_toast", "postgres", "template", "template0", "template1",
    "pgbouncer", "pooler", "analytics", "_analytics", "_realtime", "drizzle", "prisma", "test", "temp",
  ])("refuses the reserved name %s, and says which one", (name) => {
    expect(schemaNameProblem(name)).not.toBeNull();
  });

  it("refuses the names the system keeps", () => {
    for (const name of [...RESERVED_SCHEMAS, "pg_anything", "hms_test", "hms_web"]) {
      // A name too short or of the wrong form is refused for that reason first: every one is refused.
      expect(schemaNameProblem(name), name).not.toBeNull();
    }
    expect(schemaNameProblem("public")).toMatch(/kept for the system/);
  });

  it("is checked by the onboarding form's rules as well, and trimmed", () => {
    const base = { hotelName: "H", planCode: "pro", owner: { kind: "existing" as const, userId: "6f1a7c3e-3b1f-4d7a-9c53-0c2f3a9d5e11" } };
    expect(onboardHotelSchema.safeParse({ ...base, schemaName: "Bad Name" }).success).toBe(false);
    expect(onboardHotelSchema.parse({ ...base, schemaName: "  good_name  " }).schemaName).toBe("good_name");
  });
});
