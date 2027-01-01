import { execFileSync } from "../tests/exec";
import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { openMenu } from "./menu";

const PASSWORD = "my-own-password-1";
const newEmail = () => `${randomUUID()}@example.com`;
const PIN = "246810";

/** Runs `work` on the device's own database as the browser stores it (rows added this way stay readable). */
const inDevice = (page: Page, table: string, row: Record<string, unknown>) =>
  page.evaluate(
    ([name, data]) =>
      new Promise((done) => {
        void indexedDB.databases().then((all) => {
          const found = all.find((d) => d.name?.startsWith("hms-local-"))!.name!;
          const open = indexedDB.open(found);
          open.onsuccess = () => {
            const tx = open.result.transaction(name as string, "readwrite");
            tx.objectStore(name as string).add({ ...(data as object), changeId: crypto.randomUUID() });
            tx.oncomplete = () => { open.result.close(); done(null); };
          };
        });
      }),
    [table, row] as const,
  );

async function unlock(page: Page) {
  await page.getByLabel("PIN", { exact: true }).fill(PIN);
  await page.getByRole("button", { name: "Unlock" }).click();
}

async function setPin(page: Page) {
  await expect(page.getByText("Set a PIN for offline use")).toBeVisible();
  await page.getByLabel("New PIN (6 digits)").fill(PIN);
  await page.getByLabel("Repeat PIN").fill(PIN);
  await page.getByRole("button", { name: "Save PIN" }).click();
  await expect(page.getByTestId("sync-connection")).toBeVisible();
}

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
  await openMenu(page);
  await expect(page.getByRole("button", { name: "Account menu" })).toBeVisible();
}

// Offline mode and its PIN are switched off in the product for now (src/shared/features.ts), and after a restart the locked screen no longer
// shows its "Front desk" heading. Mark it to be fixed when the offline screens and the PIN are redone, not silently deleted.
test.fixme("the front desk opens without the internet, also after a restart", async ({ page, browser, context }) => {
  test.setTimeout(150_000);
  const hotelName = `Offline ${randomUUID().slice(0, 6)}`;
  const ownerEmail = newEmail();
  const superEmail = newEmail();
  const output = execFileSync("npm", ["run", "--silent", "user:create-super", "--", superEmail, "App Owner"], { encoding: "utf8" });
  const admin = await (await browser.newContext()).newPage();
  await logInAndChoosePassword(admin, superEmail, output.match(/shown once\): (\S+)/)![1]!);
  await admin.goto("/admin/hotels/new");
  await admin.getByLabel("Hotel name").fill(hotelName);
  await admin.getByLabel("Schema name").fill(`e2e_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`);
  await admin.getByLabel("Subscription plan").selectOption({ label: "Starter: ₹999 per month" });
  await admin.getByLabel("Owner name").fill("Asha");
  await admin.getByLabel("Owner email").fill(ownerEmail);
  await admin.getByRole("button", { name: "Create hotel" }).click();
  const temporary = await admin.getByTestId("temporary-password").innerText();

  // One online login. The app then keeps the hotel's data and the front desk page.
  await logInAndChoosePassword(page, ownerEmail, temporary);
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.reload();
  await setPin(page);
  await openMenu(page);
  await page.getByRole("navigation").getByRole("link", { name: "Today", exact: true }).click();
  await expect(page.getByRole("heading", { name: `Front desk: ${hotelName}` })).toBeVisible();
  await expect(page.getByTestId("connection")).toContainText("Online");
  await page.waitForFunction(async () => (await caches.keys()).length > 0 && Boolean(await caches.match("/desk")));

  await context.setOffline(true);
  // A restart: a new tab, nothing loaded, no internet.
  const restarted = await context.newPage();
  await restarted.goto("/desk");
  // The page opens, but the hotel's data stays locked until the PIN is entered.
  await expect(restarted.getByRole("heading", { name: "Front desk" })).toBeVisible();
  await expect(restarted.getByText(hotelName)).toHaveCount(0);
  await restarted.getByLabel("PIN", { exact: true }).fill("111111");
  await restarted.getByRole("button", { name: "Unlock" }).click();
  await expect(restarted.getByTestId("pin-message")).toContainText("Wrong PIN. 4 tries left.");
  await unlock(restarted);
  await expect(restarted.getByRole("heading", { name: `Front desk: ${hotelName}` })).toBeVisible();
  await expect(restarted.getByTestId("connection")).toContainText("Offline");
  await expect(restarted.getByTestId("waiting")).toContainText("0 changes waiting");
  await expect(restarted.getByText("Needs the internet")).toBeVisible();
  // The app's start page opens it too, and asks for the PIN again after a restart.
  await restarted.goto("/");
  await unlock(restarted);
  await expect(restarted.getByRole("heading", { name: `Front desk: ${hotelName}` })).toBeVisible();
  // Pages that need the server say so instead of failing.
  await restarted.goto("/hotel/managers");
  await expect(restarted.getByRole("heading", { name: "You are offline" })).toBeVisible();

  // Nobody else's copy: the page holds no names, and the data is in the device's own database.
  const cachedText = await page.evaluate(async () => (await (await caches.match("/desk"))!.text()));
  expect(cachedText).not.toContain(hotelName);
  const databases = await page.evaluate(async () => (await indexedDB.databases()).map((d) => d.name));
  expect(databases.some((name) => name?.startsWith("hms-local-"))).toBe(true);
  // What is stored is sealed: the hotel's name is nowhere in the rows.
  const stored = await page.evaluate(
    () =>
      new Promise<string>((done) => {
        void indexedDB.databases().then((all) => {
          const open = indexedDB.open(all.find((d) => d.name?.startsWith("hms-local-"))!.name!);
          open.onsuccess = () => {
            const tx = open.result.transaction("meta", "readonly");
            const get = tx.objectStore("meta").getAll();
            get.onsuccess = () => { open.result.close(); done(JSON.stringify(get.result)); };
          };
        });
      }),
  );
  expect(stored).not.toContain(hotelName);
  await context.setOffline(false);

  // A change made offline reaches the server when the internet is back. The server refuses
  // rooms for now (no room rules yet), so the person sees it, with the reason.
  await page.goto("/hotel");
  await unlock(page);
  await expect(page.getByTestId("sync-connection")).toHaveText("Online");
  await inDevice(page, "outbox", { table: "rooms", recordId: randomUUID(), op: "put", record: { number: "9" }, createdAt: new Date().toISOString() });
  await page.evaluate(() => window.dispatchEvent(new Event("focus"))); // coming back to the screen
  await expect(page.getByTestId("sync-waiting")).toHaveText("0 waiting");
  await page.getByRole("link", { name: "1 to check" }).click();
  const attention = page.getByRole("region", { name: "Needs attention" });
  await expect(attention).toContainText("This app cannot sync rooms changes.");
  await attention.getByRole("button", { name: "Dismiss" }).click();
  await expect(attention).toHaveCount(0);

  // Two people changed the same field: the second sees both values and picks one.
  await inDevice(page, "refused", {
    kind: "conflict", table: "rooms", recordId: randomUUID(), op: "put", reason: "Someone else changed the same thing.",
    madeAt: new Date().toISOString(), refusedAt: new Date().toISOString(),
    conflicts: [{ field: "price", serverValue: 1200, yourValue: 1500 }],
  });
  await page.goto("/desk"); // a new look at the device's records
  await unlock(page);
  await expect(attention).toContainText("theirs 1200, yours 1500");
  await attention.getByRole("button", { name: "Keep theirs" }).click();
  await expect(attention).toHaveCount(0);

  // Logging out warns about changes that have not synced.
  await page.goto("/hotel");
  await unlock(page);
  await expect(page.getByTestId("sync-connection")).toBeVisible();
  await context.setOffline(true);
  await inDevice(page, "outbox", { table: "rooms", recordId: randomUUID(), op: "put", record: { number: "7" }, createdAt: new Date().toISOString() });
  let warning = "";
  page.once("dialog", async (dialog) => {
    warning = dialog.message();
    await dialog.dismiss();
  });
  await openMenu(page);
  await page.getByRole("button", { name: "Account menu" }).click();
  await page.getByRole("menuitem", { name: "Log out" }).click();
  await expect.poll(() => warning).toContain("1 change has not synced yet");
  await openMenu(page);
  await expect(page.getByRole("button", { name: "Account menu" })).toBeVisible(); // still logged in
  await context.setOffline(false);

  // The owner sees the device, and can remove it.
  await page.goto("/hotel/devices");
  await expect(page.getByRole("heading", { name: "Devices" })).toBeVisible();
  await expect(page.getByRole("main").getByRole("listitem")).toHaveCount(1);
  await page.getByRole("button", { name: /^Remove / }).click();
  await page.getByRole("button", { name: "Remove device" }).click();
  await expect(page.getByText(/removed/).first()).toBeVisible();
  await expect(page.getByRole("button", { name: /^Remove / })).toHaveCount(0);
  await page.goto("/hotel/review");
  await expect(page.getByText("Nothing is waiting for your review.")).toBeVisible();
});
