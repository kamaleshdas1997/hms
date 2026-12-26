import { readFileSync } from "node:fs";
import { glob } from "node:fs/promises";
import { describe, expect, it } from "vitest";

/** Pages anyone may open, or that only show the person's own account. Everything else must be in e2e/access.spec.ts. */
const OPEN = new Set([
  "/", "/api/health", "/login", "/forgot-password", "/reset-password", "/change-password", "/account/security", "/offline", "/desk", "/sw.js",
]);

async function routes(): Promise<string[]> {
  const found: string[] = [];
  for await (const file of glob("src/app/**/{page.tsx,route.ts}")) {
    const path = "/" + file.replace(/^src\/app\//, "").replace(/\/?(page\.tsx|route\.ts)$/, "");
    found.push(path.replace(/\[[^\]]+\]/g, "").replace(/\/$/, "") || "/");
  }
  return found.sort();
}

describe("every page and API is in the access test", () => {
  it("lists each route that is not open to everyone in e2e/access.spec.ts", async () => {
    const spec = readFileSync("e2e/access.spec.ts", "utf8");
    const missing = (await routes()).filter((r) => !OPEN.has(r) && !spec.includes(`"${r}`) && !spec.includes(`"${r}/`));
    expect(missing, "Add these to PAGES or APIS in e2e/access.spec.ts, saying who may open them").toEqual([]);
  });
});
