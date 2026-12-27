// The version a release gets, from the last tag and the commits since it: `node scripts/next-version.mjs`.
// Patch by default. A commit message line `Release: minor` or `Release: major` raises it. Prints the tag, e.g. v0.2.1.
import { execFileSync } from "node:child_process";
import { pathToFileURL } from "node:url";

const BASE = "0.1.0"; // the version in package.json: the first release is this one

/** @param {string | null} lastTag e.g. "v0.2.1", or null when there is none. @param {string[]} messages full commit messages since it. */
export function nextVersion(lastTag, messages) {
  if (!lastTag) return `v${BASE}`;
  const m = lastTag.match(/^v(\d+)\.(\d+)\.(\d+)$/);
  if (!m) throw new Error(`The last tag ${lastTag} is not a version like v1.2.3.`);
  let [major, minor, patch] = m.slice(1).map(Number);
  const asked = messages.flatMap((text) => [...text.matchAll(/^Release:\s*(major|minor|patch)\s*$/gim)].map((x) => x[1].toLowerCase()));
  if (asked.includes("major")) [major, minor, patch] = [major + 1, 0, 0];
  else if (asked.includes("minor")) [minor, patch] = [minor + 1, 0];
  else patch += 1;
  return `v${major}.${minor}.${patch}`;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const git = (...args) => execFileSync("git", args, { encoding: "utf8" }).trim();
  let last = null;
  try { last = git("describe", "--tags", "--abbrev=0", "--match", "v[0-9]*"); } catch { /* no tag yet */ }
  const messages = git("log", ...(last ? [`${last}..HEAD`] : []), "--format=%B%x00").split("\0").filter((x) => x.trim());
  console.log(nextVersion(last, messages));
}
