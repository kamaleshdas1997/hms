// Lists the migrations a deploy brings, for the person who approves it: `node scripts/list-migrations.mjs https://the-app`.
// It asks the live app which commit it runs and compares the files, so it needs no access to the database.
// It fails when a migration that is already live was edited or removed.
import { execFileSync } from "node:child_process";
import { appendFileSync, readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { liveRelease } from "./smoke-check.mjs";

/** SQL that can lose data. It is a reminder for the reader, not a full check. */
export function losesData(sql) {
  const code = sql.replace(/--.*$/gm, "").replace(/\/\*[\s\S]*?\*\//g, "");
  return /\bdrop\s+(table|column|schema)\b|\btruncate\b|\bdelete\s+from\b/i.test(code);
}

/** From `git diff --name-status`: the migrations added, and the live ones that were changed or removed. */
export function readChanges(diff) {
  const added = [], touched = [];
  for (const line of diff.split("\n").filter(Boolean)) {
    const [status, file] = line.split("\t");
    const name = file.match(/^prisma\/migrations\/([^/]+)\/migration\.sql$/)?.[1];
    if (name) (status === "A" ? added : touched).push(name);
  }
  return { added: added.sort(), touched: touched.sort() };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const git = (...args) => execFileSync("git", args, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
  const say = (text) => {
    console.log(text);
    if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${text}\n`);
  };
  const base = process.argv[2]?.replace(/\/$/, "");
  const live = base ? await liveRelease(base) : null;
  let from = null;
  if (live && /^[0-9a-f]{40}$/.test(live)) {
    try { git("cat-file", "-e", `${live}^{commit}`); from = live; } catch { /* not in this repository */ }
  }
  say("## Database migrations in this release");
  if (!from) say("The live release could not be read (this may be the first one), so every migration is listed. Those already applied are skipped.");
  // An empty tree stands for "nothing is live yet".
  const start = from ?? execFileSync("git", ["hash-object", "-t", "tree", "--stdin"], { input: "", encoding: "utf8" }).trim();
  const { added, touched } = readChanges(git("diff", "--no-renames", "--name-status", start, "HEAD", "--", "prisma/migrations"));
  if (!added.length) say("None.");
  for (const name of added) say(`- \`${name}\`${losesData(readFileSync(`prisma/migrations/${name}/migration.sql`, "utf8")) ? " ⚠️ **can remove data**: read it before approving" : ""}`);
  if (touched.length) {
    say(`\n**Stopped.** These migrations are already live and were edited or removed: ${touched.join(", ")}. Put them back and write a new migration.`);
    process.exitCode = 1;
  }
}
