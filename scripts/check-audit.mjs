// Fails when a dependency has a known high or critical weakness that is not listed below with a reason.
// Run by CI: `node scripts/check-audit.mjs`. Add to IGNORED only after reading the advisory and checking that the code is not reachable.
import { execFileSync } from "node:child_process";

const IGNORED = {
  "GHSA-f763-mv98-7rv9": "mysql2 comes with the Drizzle command line tool (drizzle-kit, a dev tool). This app uses PostgreSQL only and never loads mysql2. Recheck when drizzle-kit is upgraded.",
  "GHSA-7589-6fvf-x4pw": "effect comes with the Drizzle command line tool (drizzle-kit, a dev tool) to read its config file. It is not loaded by the running app. Recheck when drizzle-kit is upgraded.",
  "GHSA-2756-j7rr-9464": "unzipper comes with ExcelJS and is used only to read an Excel file into memory and to extract zip files to disk. This app only writes Excel files (the police report) and never opens one, so no zip is ever extracted. Recheck when ExcelJS is upgraded.",
};

let report;
try {
  report = JSON.parse(execFileSync("npm", ["audit", "--json"], { encoding: "utf8", maxBuffer: 50_000_000 }));
} catch (error) {
  // npm audit exits with 1 when it finds something, and still prints the report.
  report = JSON.parse(error.stdout);
}
const found = new Map();
for (const v of Object.values(report.vulnerabilities ?? {})) {
  for (const via of v.via) {
    if (typeof via !== "object" || !["high", "critical"].includes(via.severity)) continue;
    found.set(via.url.split("/").pop(), `${v.name}: ${via.title} (${via.url})`);
  }
}
const open = [...found].filter(([id]) => !(id in IGNORED));
for (const [id] of found) if (id in IGNORED) console.log(`Known, not reachable: ${id} ${IGNORED[id]}`);
if (open.length) {
  console.error("Unreviewed high or critical weaknesses:\n" + open.map(([, note]) => `- ${note}`).join("\n"));
  process.exit(1);
}
console.log("No unreviewed high or critical weaknesses in dependencies.");
