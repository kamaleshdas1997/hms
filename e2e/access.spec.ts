import { execFileSync } from "../tests/exec";
import { randomUUID } from "node:crypto";
import { expect, test, type Browser, type BrowserContext, type Page } from "@playwright/test";
import { openMenu } from "./menu";

const PASSWORD = "my-own-password-1";
const newEmail = () => `${randomUUID()}@example.com`;
const NO_ACCESS = "You do not have access to this page";

async function logIn(page: Page, email: string, password: string, temporary = false) {
  await page.goto("/login");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Log in" }).click();
  if (temporary) {
    await page.getByLabel("Current password").fill(password);
    await page.getByLabel("New password", { exact: true }).fill(PASSWORD);
    await page.getByLabel("Repeat new password").fill(PASSWORD);
    await page.getByRole("button", { name: "Save password" }).click();
  }
  await openMenu(page);
  await expect(page.getByRole("button", { name: "Account menu" })).toBeVisible();
  await expect(page).not.toHaveURL("/change-password");
}
const newPage = async (browser: Browser) => {
  const context = await browser.newContext();
  return { context, page: await context.newPage() };
};

/** Pages and who may open them. "no" means the page says the person has no access. */
const PAGES: { path: string; owner: "yes"; manager: "yes" | "no" | "any"; super: "yes" | "no" | "any" }[] = [
  { path: "/hotel", owner: "yes", manager: "yes", super: "any" },
  { path: "/hotel/rooms", owner: "yes", manager: "yes", super: "any" },
  { path: "/hotel/police-report", owner: "yes", manager: "yes", super: "any" },
  { path: "/hotel/room-types", owner: "yes", manager: "any", super: "any" },
  { path: "/hotel/settings", owner: "yes", manager: "any", super: "any" },
  { path: "/hotel/devices", owner: "yes", manager: "any", super: "any" },
  { path: "/hotel/managers", owner: "yes", manager: "no", super: "any" },
  { path: "/hotel/permissions", owner: "yes", manager: "no", super: "any" },
  { path: "/hotel/review", owner: "yes", manager: "no", super: "any" },
  { path: "/hotel/plan", owner: "yes", manager: "no", super: "any" },
  { path: "/hotel/history", owner: "yes", manager: "no", super: "any" },
  { path: "/admin/hotels", owner: "yes", manager: "no", super: "yes" },
  { path: "/admin/hotels/new", owner: "yes", manager: "no", super: "yes" },
  { path: "/admin/plans", owner: "yes", manager: "no", super: "yes" },
  { path: "/admin/app", owner: "yes", manager: "no", super: "yes" },
  { path: "/admin/permissions", owner: "yes", manager: "no", super: "yes" },
];
// Owners are told "no" for the pages that belong to the app owner.
const ADMIN = (p: string) => p.startsWith("/admin");

/** APIs: what a logged out caller, a manager and an owner get. */
const APIS: { method: "GET" | "POST"; path: string; manager: number | "any"; owner: number | "any"; anon?: number }[] = [
  // A manager gets the report without money figures; the GST summary and the export stay with the owner.
  { method: "GET", path: "/api/reports?kind=month&on=2027-01-15", manager: 200, owner: 200 },
  { method: "GET", path: "/api/reports?kind=month&on=2027-01-15&report=gst", manager: 403, owner: 200 },
  { method: "GET", path: "/api/reports/export?type=report&from=2027-01-01&to=2027-01-31", manager: 403, owner: "any" },
  { method: "GET", path: "/api/expenses?from=2027-01-01&to=2027-01-31", manager: 403, owner: 200 },
  { method: "POST", path: "/api/expenses", manager: 403, owner: "any" },
  { method: "GET", path: "/api/usage", manager: 200, owner: 200 },
  { method: "GET", path: "/api/form-c?from=2027-01-01&to=2027-01-31", manager: "any", owner: 200 },
  { method: "POST", path: "/api/credit-notes", manager: "any", owner: "any" },
  { method: "GET", path: "/api/id-photos/not-a-real-token", manager: 403, owner: 403 },
  { method: "GET", path: "/api/google-drive/connect", manager: 403, owner: "any" },
  { method: "GET", path: "/api/google-drive/callback", manager: "any", owner: "any" },
  { method: "GET", path: "/api/offline/snapshot", manager: "any", owner: "any" },
  { method: "GET", path: "/api/offline/version", manager: "any", owner: "any" },
  { method: "GET", path: "/api/reports/police?month=2027-01&info=1", manager: 200, owner: 200 },
  { method: "GET", path: "/api/guests/id-number/00000000-0000-4000-8000-000000000000", manager: "any", owner: 400 },
  { method: "POST", path: "/api/offline/device", manager: "any", owner: "any" },
  // Without a login, a device's changes are kept only when it proves who it is and its access has ended. A bad body is refused.
  { method: "POST", path: "/api/offline/sync", manager: "any", owner: "any", anon: 400 },
];

async function createHotel(page: Page, name: string, ownerEmail: string): Promise<string> {
  await page.goto("/admin/hotels/new");
  await page.getByLabel("Hotel name").fill(name);
  await page.getByLabel("Schema name").fill(`e2e_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`);
  await page.getByLabel("Subscription plan").selectOption({ label: "Pro: ₹4,999 per month" });
  await page.getByLabel("Owner name").fill("Owner");
  await page.getByLabel("Owner email").fill(ownerEmail);
  await page.getByRole("button", { name: "Create hotel" }).click();
  await expect(page.getByTestId("temporary-password")).toBeVisible();
  return page.getByTestId("temporary-password").innerText();
}

test("every page and API refuses the wrong role and the wrong hotel", async ({ browser }) => {
  test.setTimeout(240_000);
  const superEmail = newEmail();
  const output = execFileSync("npm", ["run", "--silent", "user:create-super", "--", superEmail, "App Owner"], { encoding: "utf8" });
  const superTemp = output.match(/shown once\): (\S+)/)![1]!;
  const ownerA = newEmail();
  const ownerB = newEmail();
  const manager = newEmail();

  const s = await newPage(browser);
  await logIn(s.page, superEmail, superTemp, true);
  const tempA = await createHotel(s.page, `Access A ${randomUUID().slice(0, 4)}`, ownerA);
  const tempB = await createHotel(s.page, `Access B ${randomUUID().slice(0, 4)}`, ownerB);

  const a = await newPage(browser);
  await logIn(a.page, ownerA, tempA, true);
  await a.page.goto("/hotel/managers");
  await a.page.getByRole("button", { name: "Add a manager" }).click();
  await a.page.getByLabel("Name").fill("Manager");
  await a.page.getByLabel("Email").fill(manager);
  await a.page.getByRole("button", { name: "Add manager" }).click();
  const tempManager = await a.page.getByTestId("temporary-password").innerText();
  const m = await newPage(browser);
  await logIn(m.page, manager, tempManager, true);
  const b = await newPage(browser);
  await logIn(b.page, ownerB, tempB, true);
  const anon = await newPage(browser);

  // A page the person may not open says so, or sends them to log in. It never shows the page.
  const heading = async (page: Page, path: string) => {
    await page.goto(path);
    // A page that sends the person to log in does it once its first chunk has arrived.
    await expect(page.locator("h1").first()).toBeVisible();
    return { url: new URL(page.url()).pathname, denied: await page.getByText(NO_ACCESS).count() > 0 };
  };
  for (const p of PAGES) {
    const loggedOut = await heading(anon.page, p.path);
    expect(loggedOut.url, `${p.path} when logged out`).toBe("/login");
    const asOwner = await heading(a.page, p.path);
    if (ADMIN(p.path)) expect(asOwner.denied, `${p.path} for a hotel owner`).toBe(true);
    else expect(asOwner.denied, `${p.path} for the owner`).toBe(false);
    const asB = await heading(b.page, p.path);
    expect(asB.denied, `${p.path} for the other hotel's owner`).toBe(ADMIN(p.path));
    const asManager = await heading(m.page, p.path);
    if (p.manager !== "any") expect(asManager.denied, `${p.path} for a manager`).toBe(p.manager === "no");
    const asSuper = await heading(s.page, p.path);
    if (p.super !== "any") expect(asSuper.denied, `${p.path} for the app owner`).toBe(p.super === "no");
  }

  const call = (context: BrowserContext, api: (typeof APIS)[number]) =>
    context.request.fetch(api.path, { method: api.method, data: api.method === "POST" ? {} : undefined, failOnStatusCode: false, maxRedirects: 0 });
  for (const api of APIS) {
    const label = `${api.method} ${api.path}`;
    expect((await call(anon.context, api)).status(), `${label} when logged out`).toBe(api.anon ?? 401);
    const asManager = (await call(m.context, api)).status();
    if (api.manager !== "any") expect(asManager, `${label} for a manager`).toBe(api.manager);
    else expect(asManager, `${label} for a manager`).toBeLessThan(500);
    const asOwner = (await call(a.context, api)).status();
    if (api.owner !== "any") expect(asOwner, `${label} for the owner`).toBe(api.owner);
    else expect(asOwner, `${label} for the owner`).toBeLessThan(500);
  }

  // The wrong hotel: another hotel's owner sees only their own data, and a made-up room id shows nothing.
  const reportA = await (await a.context.request.get("/api/usage")).json();
  const reportB = await (await b.context.request.get("/api/usage")).json();
  // Hotel A has the manager and hotel B has not: each owner's counts are only their own.
  expect(reportA.staff.used).toBe(1);
  expect(reportB.staff.used).toBe(0);
  const snapA = await a.context.request.get(`/api/offline/snapshot?deviceId=${randomUUID()}`, { failOnStatusCode: false });
  expect(snapA.status()).toBeLessThan(500);
  await b.page.goto(`/hotel/rooms/${randomUUID()}`);
  await expect(b.page.getByRole("heading", { name: /Room/ })).toHaveCount(0);

  // The health check is open to everyone and shows no data.
  const health = await anon.context.request.get("/api/health");
  expect(health.status()).toBe(200);
  expect(Object.keys(await health.json()).sort()).toEqual(["dbMs", "ok", "release"]);

  // The security headers reach every kind of response.
  const response = await anon.context.request.get("/login");
  const headers = response.headers();
  expect(headers["x-frame-options"]).toBe("DENY");
  expect(headers["x-content-type-options"]).toBe("nosniff");
  expect(headers["content-security-policy"]).toContain("frame-ancestors 'none'");
  const api = await anon.context.request.get("/api/usage", { failOnStatusCode: false });
  expect(api.headers()["x-content-type-options"]).toBe("nosniff");
});
