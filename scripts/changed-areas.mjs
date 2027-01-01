// Says which parts of the repository a change touches, so that each workflow runs only for its own part.
//   node scripts/changed-areas.mjs <base commit> <head commit>
// prints `app=true`, `db=true`, `ci=true` lines for GitHub Actions (written to $GITHUB_OUTPUT too). With no base, everything is true.
//   app: what the running app is made of or tested by.  db: migrations, the schema and what handles them.  ci: the workflows and their scripts.
// A change to documents only touches nothing, so nothing runs.
import { execFileSync } from "node:child_process";
import { appendFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

const AREAS = {
  db: [/^drizzle\//, /^supabase\//, /^scripts\/(backup-database\.ts|list-migrations\.mjs|app-login\.ts|admin-db\.ts|migrate\.ts)$/, /^src\/server\/(migrations|provision)\.ts$/, /^tests\/(migrations-.*|isolat.*|local-stack)\.ts$/],
  // src/server/schema is also app: it decides the types the app code is written against. A migration alone is not.
  app: [
    /^src\//, /^public\//, /^e2e\//, /^tests\//, /^scripts\/(?!backup-database|list-migrations|changed-areas|next-version|release|smoke-check)/,
    /^package(-lock)?\.json$/, /^(next\.config|tsconfig|eslint\.config|playwright\.config|vitest\.config|drizzle\.config)\./, /^vercel\.json$/, /^\.env\.example$/,
  ],
  ci: [/^\.github\//, /^scripts\/(changed-areas|release|smoke-check|next-version|list-migrations)\./, /^tests\/(release|ci)\.test\.ts$/],
};

/** @param {string[]} files */
export function classify(files) {
  const out = { app: false, db: false, ci: false };
  for (const file of files) for (const [area, patterns] of Object.entries(AREAS)) if (patterns.some((p) => p.test(file))) out[area] = true;
  return out;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [base, head = "HEAD"] = process.argv.slice(2);
  let result = { app: true, db: true, ci: true };
  if (base && !/^0+$/.test(base)) {
    try {
      const files = execFileSync("git", ["diff", "--name-only", base, head], { encoding: "utf8" }).split("\n").filter(Boolean);
      result = classify(files);
      console.log(`Changed files: ${files.length}`);
    } catch {
      console.log("Could not compare with the earlier commit, so everything runs."); // a rewritten history, or a shallow checkout
    }
  } else console.log("No earlier commit to compare with, so everything runs.");
  for (const [area, on] of Object.entries(result)) {
    console.log(`${area}=${on}`);
    if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `${area}=${on}\n`);
  }
}
