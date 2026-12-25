import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";

const PASSWORD = "my-own-password-1";

async function logInAsNewSuperUser(page: Page) {
  const email = `${randomUUID()}@example.com`;
  const output = execFileSync(
    "npm",
    ["run", "--silent", "user:create-super", "--", email, "App Owner"],
    { encoding: "utf8" },
  );
  const temporary = output.match(/shown once\): (\S+)/)![1]!;
  await page.goto("/login");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(temporary);
  await page.getByRole("button", { name: "Log in" }).click();
  await page.getByLabel("Current password").fill(temporary);
  await page.getByLabel("New password", { exact: true }).fill(PASSWORD);
  await page.getByLabel("Repeat new password").fill(PASSWORD);
  await page.getByRole("button", { name: "Save password" }).click();
  await expect(page).toHaveURL("/admin/hotels");
}

const pngSize = (bytes: Buffer) => `${bytes.readUInt32BE(16)}x${bytes.readUInt32BE(20)}`;

test("can be installed as an app on a phone or a computer", async ({ page, request }) => {
  const manifest = await (await request.get("/manifest.webmanifest")).json();
  expect(manifest).toMatchObject({
    name: "Hotel management",
    start_url: "/",
    scope: "/",
    display: "standalone",
  });
  const purposes = new Map<string, string>();
  for (const icon of manifest.icons) {
    const reply = await request.get(icon.src);
    expect(reply.status(), icon.src).toBe(200);
    expect(reply.headers()["content-type"]).toBe("image/png");
    expect(pngSize(await reply.body()), icon.src).toBe(icon.sizes);
    purposes.set(`${icon.sizes} ${icon.purpose}`, icon.src);
  }
  // Chrome and Edge need these two. Android uses the maskable one for round icons.
  expect([...purposes.keys()]).toEqual(
    expect.arrayContaining(["192x192 any", "512x512 any", "512x512 maskable"]),
  );

  await page.goto("/login");
  await expect(page.locator('link[rel="manifest"]')).toHaveAttribute("href", "/manifest.webmanifest");
  // iPhones ignore the manifest's icons and take these.
  await expect(page.locator('link[rel="apple-touch-icon"]')).toHaveAttribute("href", /apple-touch-icon\.png/);
  await expect(page.locator('meta[name="mobile-web-app-capable"], meta[name="apple-mobile-web-app-capable"]').first()).toHaveAttribute("content", "yes");
  await expect(page.locator('meta[name="theme-color"]')).toHaveAttribute("content", "#17604a");
  const apple = await request.get("/icons/apple-touch-icon.png");
  expect(pngSize(await apple.body())).toBe("180x180");

  const worker = await request.get("/sw.js");
  expect(worker.headers()["content-type"]).toContain("javascript");
  expect(worker.headers()["cache-control"]).toContain("no-cache");
});

test("opens without the internet, and saves no pages or personal data", async ({ page, context }) => {
  test.setTimeout(90_000);
  await logInAsNewSuperUser(page);
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.reload();
  expect(await page.evaluate(() => Boolean(navigator.serviceWorker.controller))).toBe(true);

  const saved = await page.evaluate(async () => {
    const urls: string[] = [];
    for (const name of await caches.keys()) {
      for (const request of await (await caches.open(name)).keys()) urls.push(new URL(request.url).pathname);
    }
    return urls;
  });
  expect(saved).toContain("/offline");
  for (const path of saved) {
    expect(path, "only files that are the same for everyone").toMatch(/^\/(_next\/static\/|icons\/|fonts\/|offline$|desk$)/);
  }

  await context.setOffline(true);
  await page.goto("/admin/hotels");
  await expect(page.getByRole("heading", { name: "You are offline" })).toBeVisible();
  // The style file came from the device too: this is the page colour.
  expect(await page.evaluate(() => getComputedStyle(document.body).backgroundColor)).toBe("rgb(245, 247, 245)");
  await expect(page.getByText("Super user")).toHaveCount(0); // nothing of the logged-in page

  await context.setOffline(false);
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByRole("heading", { name: "Hotels" })).toBeVisible();
});

test("pages fit phone, tablet and desktop screens", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "sets its own screen sizes");
  test.setTimeout(90_000);
  await logInAsNewSuperUser(page);
  const sizes = [
    { width: 360, height: 740 },
    { width: 768, height: 1024 },
    { width: 1280, height: 800 },
  ];
  for (const size of sizes) {
    await page.setViewportSize(size);
    for (const path of ["/admin/hotels", "/admin/hotels/new", "/admin/permissions", "/change-password", "/offline"]) {
      await page.goto(path);
      await expect(page.locator("h1")).toBeVisible();
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - window.innerWidth,
      );
      expect(overflow, `${path} at ${size.width}px`).toBeLessThanOrEqual(0);
    }
  }
});
