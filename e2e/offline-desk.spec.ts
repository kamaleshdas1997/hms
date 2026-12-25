import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";

const PASSWORD = "my-own-password-1";
const newEmail = () => `${randomUUID()}@example.com`;

async function logInAndChoosePassword(page: Page, email: string, temporary: string) {
  await page.goto("/login");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(temporary);
  await page.getByRole("button", { name: "Log in" }).click();
  await page.getByLabel("Current password").fill(temporary);
  await page.getByLabel("New password", { exact: true }).fill(PASSWORD);
  await page.getByLabel("Repeat new password").fill(PASSWORD);
  await page.getByRole("button", { name: "Save password" }).click();
  await expect(page).not.toHaveURL("/change-password");
  await expect(page.getByRole("button", { name: "Log out" })).toBeVisible();
}

test("the front desk opens without the internet, also after a restart", async ({ page, browser, context }) => {
  test.setTimeout(150_000);
  const hotelName = `Offline ${randomUUID().slice(0, 6)}`;
  const ownerEmail = newEmail();
  const superEmail = newEmail();
  const output = execFileSync("npm", ["run", "--silent", "user:create-super", "--", superEmail, "App Owner"], { encoding: "utf8" });
  const admin = await (await browser.newContext()).newPage();
  await logInAndChoosePassword(admin, superEmail, output.match(/shown once\): (\S+)/)![1]!);
  await admin.goto("/admin/hotels/new");
  await admin.getByLabel("Hotel name").fill(hotelName);
  await admin.getByLabel("Subscription plan").selectOption({ label: "Starter: ₹999 per month" });
  await admin.getByLabel("Owner name").fill("Asha");
  await admin.getByLabel("Owner email").fill(ownerEmail);
  await admin.getByRole("button", { name: "Create hotel" }).click();
  const temporary = await admin.getByTestId("temporary-password").innerText();

  // One online login. The app then keeps the hotel's data and the front desk page.
  await logInAndChoosePassword(page, ownerEmail, temporary);
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.reload();
  await page.getByRole("navigation").getByRole("link", { name: "Front desk" }).click();
  await expect(page.getByRole("heading", { name: `Front desk: ${hotelName}` })).toBeVisible();
  await expect(page.getByTestId("connection")).toContainText("Online");
  await page.waitForFunction(async () => (await caches.keys()).length > 0 && Boolean(await caches.match("/desk")));

  await context.setOffline(true);
  // A restart: a new tab, nothing loaded, no internet.
  const restarted = await context.newPage();
  await restarted.goto("/desk");
  await expect(restarted.getByRole("heading", { name: `Front desk: ${hotelName}` })).toBeVisible();
  await expect(restarted.getByTestId("connection")).toContainText("Offline");
  await expect(restarted.getByTestId("waiting")).toContainText("0 changes waiting");
  await expect(restarted.getByText("Needs the internet")).toBeVisible();
  // The app's start page opens it too.
  await restarted.goto("/");
  await expect(restarted.getByRole("heading", { name: `Front desk: ${hotelName}` })).toBeVisible();
  // Pages that need the server say so instead of failing.
  await restarted.goto("/hotel/managers");
  await expect(restarted.getByRole("heading", { name: "You are offline" })).toBeVisible();

  // Nobody else's copy: the page holds no names, and the data is in the device's own database.
  const cachedText = await page.evaluate(async () => (await (await caches.match("/desk"))!.text()));
  expect(cachedText).not.toContain(hotelName);
  expect(await page.evaluate(async () => (await indexedDB.databases()).map((d) => d.name))).toContain("hms-local");
  await context.setOffline(false);

  // A change made offline reaches the server when the internet is back. The server refuses
  // rooms for now (no room rules yet), so the person sees it, with the reason.
  await page.goto("/hotel");
  await expect(page.getByTestId("sync-connection")).toHaveText("Online");
  await page.evaluate(
    () =>
      new Promise((done) => {
        const open = indexedDB.open("hms-local");
        open.onsuccess = () => {
          const tx = open.result.transaction("outbox", "readwrite");
          tx.objectStore("outbox").add({
            changeId: crypto.randomUUID(), table: "rooms", recordId: crypto.randomUUID(),
            op: "put", record: { number: "9" }, createdAt: new Date().toISOString(),
          });
          tx.oncomplete = () => { open.result.close(); done(null); };
        };
      }),
  );
  await page.evaluate(() => window.dispatchEvent(new Event("focus"))); // coming back to the screen
  await expect(page.getByTestId("sync-waiting")).toHaveText("0 waiting");
  await page.getByRole("link", { name: "1 refused" }).click();
  const attention = page.getByRole("region", { name: "Needs attention" });
  await expect(attention).toContainText("This app cannot sync rooms changes.");
  await attention.getByRole("button", { name: "Dismiss" }).click();
  await expect(attention).toHaveCount(0);

  // Two people changed the same field: the second sees both values and picks one.
  await page.evaluate(
    () =>
      new Promise((done) => {
        const open = indexedDB.open("hms-local");
        open.onsuccess = () => {
          const tx = open.result.transaction("refused", "readwrite");
          tx.objectStore("refused").add({
            kind: "conflict", changeId: crypto.randomUUID(), table: "rooms", recordId: crypto.randomUUID(), op: "put",
            reason: "Someone else changed the same thing.", madeAt: new Date().toISOString(), refusedAt: new Date().toISOString(),
            conflicts: [{ field: "price", serverValue: 1200, yourValue: 1500 }],
          });
          tx.oncomplete = () => { open.result.close(); done(null); };
        };
      }),
  );
  await page.goto("/desk");
  await expect(attention).toContainText("theirs 1200, yours 1500");
  await attention.getByRole("button", { name: "Keep theirs" }).click();
  await expect(attention).toHaveCount(0);
});
