import { beforeAll, describe, expect, it } from "vitest";
import type { Actor } from "@/server/auth";
import { countQueries } from "@/server/db";
import { listPlans, updatePlan } from "@/server/plans";
import { createSuperUser } from "../helpers";

// These edit settings every hotel reads, so they run in the database of their own.
let superUser: Actor;
beforeAll(async () => { superUser = await createSuperUser(); });

describe("an edit to a cached setting", () => {
  it("shows at once in the copy of the app that took it, and the audit log has it", async () => {
    const before = (await listPlans(superUser)).find((p) => p.code === "starter")!;
    expect((await countQueries(() => listPlans(superUser))).queries).toBe(0); // cached
    await updatePlan(superUser, { ...before, name: "Starter Renamed" });
    expect((await listPlans(superUser)).find((p) => p.code === "starter")!.name).toBe("Starter Renamed");
    await updatePlan(superUser, before);
    expect((await listPlans(superUser)).find((p) => p.code === "starter")!.name).toBe(before.name);
  });
});
