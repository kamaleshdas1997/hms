import { describe, expect, it } from "vitest";
import { classify } from "../scripts/changed-areas.mjs";
import { nextVersion } from "../scripts/next-version.mjs";

describe("which workflows a change runs", () => {
  it("runs nothing for documents", () => {
    expect(classify(["README.md", "docs/task-flow.md", "CLAUDE.md"])).toEqual({ app: false, db: false, ci: false });
  });
  it("runs only the database workflow for a migration or the database tools", () => {
    expect(classify(["drizzle/platform/0001_x.sql", "drizzle/hotel/0001_y.sql"])).toEqual({ app: false, db: true, ci: false });
    expect(classify(["supabase/config.jsonc", "scripts/backup-database.ts"])).toEqual({ app: false, db: true, ci: false });
  });
  it("runs both for a change of the schema, because the app is written against its types", () => {
    expect(classify(["src/server/schema/hotel.ts", "drizzle/hotel/0001_x.sql"])).toEqual({ app: true, db: true, ci: false });
  });
  it("runs only the app for app code", () => {
    expect(classify(["src/app/page.tsx"])).toEqual({ app: true, db: false, ci: false });
    expect(classify(["package-lock.json"])).toMatchObject({ app: true, db: false });
  });
  it("runs only the workflows for a workflow change", () => {
    expect(classify([".github/workflows/deploy.yml"])).toEqual({ app: false, db: false, ci: true });
    expect(classify(["scripts/release.mjs"])).toMatchObject({ ci: true });
  });
  it("runs each area a mixed change touches", () => {
    expect(classify(["README.md", "src/a.ts", "drizzle/platform/0001_x.sql"])).toEqual({ app: true, db: true, ci: false });
  });
});

describe("the version of a release", () => {
  it("starts at the version in package.json, and goes up by one patch by default", () => {
    expect(nextVersion(null, ["Add a thing"])).toBe("v0.1.0");
    expect(nextVersion("v0.1.0", ["Add a thing", "Fix a thing"])).toBe("v0.1.1");
  });
  it("goes up by a minor or a major version when a commit says so, the largest winning", () => {
    expect(nextVersion("v0.1.4", ["Add a thing\n\nRelease: minor\n"])).toBe("v0.2.0");
    expect(nextVersion("v1.4.9", ["x\n\nRelease: minor", "y\n\nRelease: major"])).toBe("v2.0.0");
    expect(nextVersion("v1.2.3", ["We said Release: major in the middle of a line"])).toBe("v1.2.4");
  });
  it("refuses a tag that is not a version", () => {
    expect(() => nextVersion("v1.2", [])).toThrow("not a version");
  });
});
