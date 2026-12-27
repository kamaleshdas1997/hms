import { execFileSync } from "node:child_process";
import { expect, it } from "vitest";

// The test database is built from the migrations alone. If it differs from schema.prisma, someone changed one without the other.
it("the migrations build exactly the database that schema.prisma describes", () => {
  const script = execFileSync("npx", ["prisma", "migrate", "diff", "--from-config-datasource", "--to-schema", "prisma/schema.prisma", "--script"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
  const sql = script.replace(/^(--.*|Loaded .*)$/gm, "").trim();
  expect(sql, "Run `npx prisma migrate dev` to make the missing migration").toBe("");
});
