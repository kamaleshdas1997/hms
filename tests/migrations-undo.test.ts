import { existsSync, readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";

/** Migrations up to here were applied before the rule that each has a reviewed undo script (docs/migrations.md). */
const LAST_WITHOUT_UNDO = "20261226150000_photo_retention";

describe("migrations", () => {
  it("each new migration has a reviewed down.sql", () => {
    const missing = readdirSync("prisma/migrations", { withFileTypes: true })
      .filter((d) => d.isDirectory() && d.name > LAST_WITHOUT_UNDO && !existsSync(`prisma/migrations/${d.name}/down.sql`))
      .map((d) => d.name);
    expect(missing, "Add a reviewed down.sql to each (see docs/migrations.md)").toEqual([]);
  });
});
