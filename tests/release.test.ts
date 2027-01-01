import { randomUUID } from "node:crypto";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { backUp, backupName, expiredBackups, waitingMigrations, type BackupStore } from "../scripts/backup-database";
import { losesData, readChanges } from "../scripts/list-migrations.mjs";
import { deploymentUrl, release } from "../scripts/release.mjs";
import { smokeCheck } from "../scripts/smoke-check.mjs";

const URL = "https://hotel.example";
const NEW = "https://hms-new.vercel.app";
const OLD = "https://hms-old.vercel.app";

/** A pretend Vercel: which release each address serves, and which releases are broken. */
function vercelWith({ live = "old" as string | null, broken = [] as string[], brokenOnceLive = [] as string[], fail = {} as Record<string, number> } = {}) {
  const calls: string[] = [];
  const state = { live };
  const serves = (url: string) => (url === URL ? state.live : url === NEW ? "new" : "old");
  const works = (url: string) => !broken.includes(serves(url) ?? "") && !(url === URL && brokenOnceLive.includes(state.live ?? ""));
  const vercel = async (...args: string[]) => {
    calls.push(args[0]!);
    if (fail[args[0]!]) { fail[args[0]!]! -= 1; throw new Error(`${args[0]} refused`); }
    if (args[0] === "inspect") { if (!state.live) throw new Error("not found"); return JSON.stringify({ url: "hms-old.vercel.app" }); }
    if (args[0] === "deploy") { expect(args).toContain("--skip-domain"); return JSON.stringify({ deployment: { url: NEW } }); }
    if (args[0] === "promote") state.live = "new";
    if (args[0] === "rollback") { expect(args[1]).toBe(OLD); state.live = "old"; }
    return "";
  };
  const answering = async (url: string) => (serves(url) !== null && works(url) ? serves(url) : null);
  const check = async (url: string, wanted?: string) => {
    const now = await answering(url);
    return now !== null && (!wanted || now === wanted) ? { ok: true, reason: "" } : { ok: false, reason: `saw ${now}` };
  };
  return { calls, state, run: () => release({ vercel, check, answering, url: URL, release: "new", log: () => {}, retryMs: 0 }) };
}

describe("releasing", () => {
  it("makes a good release live after checking it", async () => {
    const v = vercelWith();
    expect(await v.run()).toMatchObject({ ok: true, live: "new" });
    expect(v.calls).toEqual(["inspect", "deploy", "promote"]);
  });
  it("never makes a release live that fails at its own address", async () => {
    const v = vercelWith({ broken: ["new"] });
    expect(await v.run()).toMatchObject({ ok: false, live: "previous" });
    expect(v.calls).toEqual(["inspect", "deploy"]);
    expect(v.state.live).toBe("old");
  });
  it("restores the release before it when it fails once live, and tries again when Vercel is busy", async () => {
    const v = vercelWith({ brokenOnceLive: ["new"], fail: { rollback: 2 } });
    expect(await v.run()).toMatchObject({ ok: false, live: "previous" });
    expect(v.calls).toEqual(["inspect", "deploy", "promote", "rollback", "rollback", "rollback"]);
    expect(v.state.live).toBe("old");
  });
  it("says so loudly when the previous release cannot be restored", async () => {
    const result = await vercelWith({ brokenOnceLive: ["new"], fail: { rollback: 3 } }).run();
    expect(result).toMatchObject({ ok: false, live: "unknown" });
    expect(result.message).toContain("could NOT be restored");
    expect(result.message).toContain(OLD);
  });
  it("leaves the previous release alone when the new one never went live", async () => {
    const v = vercelWith({ fail: { promote: 1 } });
    expect(await v.run()).toMatchObject({ ok: false, live: "previous" });
    expect(v.calls).not.toContain("rollback");
  });
  it("handles the first release, good or bad", async () => {
    expect(await vercelWith({ live: null }).run()).toMatchObject({ ok: true, live: "new" });
    const bad = vercelWith({ live: null, brokenOnceLive: ["new"] });
    expect(await bad.run()).toMatchObject({ ok: false, live: "unknown" });
    expect(bad.calls).not.toContain("rollback");
  });
  it("changes nothing when an app is live but there is no known way back", async () => {
    const v = vercelWith({ fail: { inspect: 1 } });
    await expect(v.run()).rejects.toThrow("Nothing was changed");
    expect(v.calls).toEqual(["inspect"]);
  });
  it("reads the address from JSON or plain text", () => {
    expect(deploymentUrl('{"url":"a.vercel.app"}')).toBe("https://a.vercel.app");
    expect(deploymentUrl("Done\nhttps://a-b.vercel.app\n")).toBe("https://a-b.vercel.app");
    expect(() => deploymentUrl("{}")).toThrow();
  });
});

describe("the smoke check", () => {
  const app = (over: { login?: number; ok?: boolean; page?: string } = {}) => async (url: string) =>
    url.endsWith("/login")
      ? new Response(over.page ?? "<button>Log in</button>", { status: over.login ?? 200 })
      : Response.json({ ok: over.ok ?? true, release: "abc" }, { status: over.ok === false ? 503 : 200 });
  const check = (fetch: unknown, wanted?: string) => smokeCheck(URL, { release: wanted, tries: 1, log: () => {}, fetch: fetch as typeof globalThis.fetch });

  it("passes only when the login page, the database and the release are right", async () => {
    expect((await check(app(), "abc")).ok).toBe(true);
    expect((await check(app(), "other")).reason).toContain("abc is answering");
    expect((await check(app({ ok: false }))).reason).toContain("database");
    expect((await check(app({ login: 500 }))).reason).toContain("500");
    expect((await check(app({ page: "Sign in to Vercel" }))).reason).toContain("login form");
    expect((await check(app({ login: 401 }))).reason).toContain("VERCEL_AUTOMATION_BYPASS_SECRET");
    expect((await check(async () => { throw new Error("refused"); })).reason).toContain("refused");
  });
});

describe("listing migrations", () => {
  it("splits new ones from live ones that were touched", () => {
    expect(readChanges("A\tdrizzle/platform/0002_b.sql\nA\tdrizzle/hotel/0001_c.sql\nM\tdrizzle/platform/0001_a.sql\nM\tsrc/server/db.ts\n"))
      .toEqual({ added: ["hotel/0001_c", "platform/0002_b"], touched: ["platform/0001_a"] });
  });
  it("warns about SQL that can remove data, not about comments", () => {
    expect(losesData('ALTER TABLE x DROP COLUMN "y"')).toBe(true);
    expect(losesData("-- drop table x\ncreate table y ()")).toBe(false);
  });
});

describe("the backup before migrations", () => {
  const url = process.env.DIRECT_URL!;
  const withOneMore = () => {
    const folder = mkdtempSync(path.join(tmpdir(), "migrations-"));
    writeFileSync(path.join(folder, "9999_next.sql"), "select 1;");
    return folder;
  };
  const memory = (names: string[] = []): BackupStore & { files: string[] } => {
    const files = [...names];
    return { files, put: async (n) => void files.push(n), list: async () => files, remove: async (gone) => void files.splice(0, files.length, ...files.filter((f) => !gone.includes(f))) };
  };
  it("is taken only when a migration is waiting", async () => {
    expect(await waitingMigrations(url)).toEqual({ waiting: [], empty: false });
    const store = memory();
    expect(await backUp(url, store, new Date(), async () => { throw new Error("not needed"); })).toContain("no backup is needed");
    expect(await backUp(url, store, new Date(), async () => new Uint8Array(2048), withOneMore())).toContain("2 KB");
    expect(store.files).toHaveLength(1);
  });
  it("fails, so that the deploy stops, when the copy cannot be made or stored", async () => {
    await expect(backUp(url, memory(), new Date(), async () => { throw new Error("no dump"); }, withOneMore())).rejects.toThrow("no dump");
    await expect(backUp(url, { ...memory(), put: async () => { throw new Error("full"); } }, new Date(), async () => new Uint8Array(1), withOneMore())).rejects.toThrow("full");
  });
  it("erases copies older than 14 days, never the newest, and leaves other files", () => {
    const now = new Date("2027-02-01T00:00:00Z");
    const at = (d: string) => backupName(new Date(`${d}T00:00:00Z`));
    expect(expiredBackups([at("2027-01-01"), at("2027-01-25"), `note-${randomUUID()}`], now)).toEqual([at("2027-01-01")]);
    expect(expiredBackups([at("2026-01-01")], now)).toEqual([]);
  });
});
