// After a deploy: `node scripts/smoke-check.mjs https://the-app`. Checks the login page opens and the app reaches its database.
const base = process.argv[2]?.replace(/\/$/, "");
if (!base) { console.error("Usage: node scripts/smoke-check.mjs <app address>"); process.exit(2); }

async function get(path, tries = 6) {
  for (let i = 1; i <= tries; i++) {
    try {
      const res = await fetch(base + path, { redirect: "manual" });
      if (res.status === 200) return res;
      console.log(`${path}: HTTP ${res.status} (try ${i} of ${tries})`);
    } catch (error) {
      console.log(`${path}: ${error.message} (try ${i} of ${tries})`);
    }
    await new Promise((r) => setTimeout(r, 10_000));
  }
  return null;
}

const login = await get("/login");
if (!login || !(await login.text()).includes("Log in")) { console.error("The login page did not open."); process.exit(1); }
const health = await get("/api/health");
if (!health || (await health.json()).ok !== true) { console.error("The app could not reach its database."); process.exit(1); }
console.log("Smoke check passed.");
