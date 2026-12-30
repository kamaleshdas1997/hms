// Checks that a deployed app works: the login page opens, the app reaches its database, and, when a release is given, that
// this release is the one answering. By hand: `node scripts/smoke-check.mjs https://the-app [release]`.
import { pathToFileURL } from "node:url";

/** A small transaction slower than this is worth a warning. It does not fail the check. */
export const SLOW_DATABASE_MS = 1500;

/** The release (commit) an address is serving, or null when the app does not answer or its database is not reachable. */
export async function liveRelease(base, { fetch: get = fetch, headers = {} } = {}) {
  try {
    const res = await get(`${base}/api/health`, { redirect: "manual", headers });
    const body = await res.json();
    if (res.status === 200 && body.ok === true && typeof body.dbMs === "number" && body.dbMs > SLOW_DATABASE_MS) {
      console.warn(`Warning: one small database transaction took ${body.dbMs} ms. Pages make several, so people will wait. Is the database in a region far from the app and its users?`);
    }
    return res.status === 200 && body.ok === true ? String(body.release) : null;
  } catch {
    return null;
  }
}

/**
 * Tries for about a minute, because a new release needs a moment to start.
 * @param {string} base
 * @param {{ release?: string, bypass?: string, tries?: number, waitMs?: number, fetch?: typeof fetch, log?: (line: string) => void }} [options]
 * @returns {Promise<{ ok: boolean, reason: string }>}
 */
export async function smokeCheck(base, { release, bypass, tries = 6, waitMs = 10_000, fetch: get = fetch, log = console.log } = {}) {
  // Vercel asks for a login on addresses that are not live yet. This header lets our own check in.
  const headers = bypass ? { "x-vercel-protection-bypass": bypass } : {};
  let reason = "";
  for (let i = 1; i <= tries; i++) {
    try {
      const login = await get(`${base}/login`, { redirect: "manual", headers });
      const page = login.status === 200 ? await login.text() : "";
      const answering = page.includes("Log in") ? await liveRelease(base, { fetch: get, headers }) : null;
      if ([301, 302, 303, 307, 308, 401, 403].includes(login.status)) reason = `the login page is closed off (HTTP ${login.status}). For an address that is not live yet, set VERCEL_AUTOMATION_BYPASS_SECRET`;
      else if (login.status !== 200) reason = `the login page answered HTTP ${login.status}`;
      else if (!page.includes("Log in")) reason = "the login page did not show the login form";
      else if (answering === null) reason = "the app could not reach its database";
      else if (release && answering !== release) reason = `release ${answering} is answering, not ${release}`;
      else return { ok: true, reason: "" };
    } catch (error) {
      reason = `no answer (${error instanceof Error ? error.message : error})`;
    }
    log(`Try ${i} of ${tries}: ${reason}`);
    if (i < tries) await new Promise((r) => setTimeout(r, waitMs));
  }
  return { ok: false, reason };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const base = process.argv[2]?.replace(/\/$/, "");
  if (!base) { console.error("Usage: node scripts/smoke-check.mjs <app address> [release]"); process.exit(2); }
  const result = await smokeCheck(base, { release: process.argv[3] });
  if (!result.ok) { console.error(`Smoke check failed: ${result.reason}.`); process.exit(1); }
  console.log("Smoke check passed.");
}
