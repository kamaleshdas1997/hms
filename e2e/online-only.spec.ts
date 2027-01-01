// Runs only with offline mode switched off, as the app is by default: E2E_OFFLINE=0 npx playwright test e2e/online-only.spec.ts
import { execFileSync } from "../tests/exec";
import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { openMenu } from "./menu";
import { addRoomType, addRoomsForm } from "./rooms-ui";

test.skip(process.env.E2E_OFFLINE !== "0", "Offline mode is on in this run.");

const PASSWORD = "my-own-password-1";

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
}

test("the front desk opens by itself, with no PIN, no service worker and no offline screens", async ({ page, browser }) => {
  test.setTimeout(120_000);
  const superEmail = `${randomUUID()}@example.com`;
  const ownerEmail = `${randomUUID()}@example.com`;
  const hotelName = `Online ${randomUUID().slice(0, 4)}`;
  const output = execFileSync("npm", ["run", "--silent", "user:create-super", "--", superEmail, "App Owner"], { encoding: "utf8" });
  await logInAndChoosePassword(page, superEmail, output.match(/shown once\): (\S+)/)![1]!);
  await page.goto("/admin/hotels/new");
  await page.getByLabel("Hotel name").fill(hotelName);
  await page.getByLabel("Schema name").fill(`e2e_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`);
  await page.getByLabel("Subscription plan").selectOption({ label: "Starter: ₹999 per month" });
  await page.getByLabel("Owner name").fill("Asha");
  await page.getByLabel("Owner email").fill(ownerEmail);
  await page.getByRole("button", { name: "Create hotel" }).click();
  const temporary = await page.getByTestId("temporary-password").innerText();

  const owner = await (await browser.newContext()).newPage();
  await logInAndChoosePassword(owner, ownerEmail, temporary);
  await expect(owner.getByText("Set a PIN for offline use")).toHaveCount(0);
  await expect(owner.getByTestId("sync-connection")).toHaveCount(0);
  await openMenu(owner);
  await expect(owner.getByRole("link", { name: "Devices" })).toHaveCount(0);
  await expect(owner.getByRole("link", { name: "Held changes" })).toHaveCount(0);

  await addRoomType(owner, "Double", "2000");
  const one = await addRoomsForm(owner, "one");
  await one.getByLabel("Room number").fill("101");
  await one.getByRole("button", { name: "Add room" }).click();
  await owner.keyboard.press("Escape");

  // The desk is the first page of this visit to ask for the device's data, and it opens without asking for a PIN.
  await owner.goto("/desk");
  await expect(owner.getByRole("heading", { name: "Today", exact: true })).toBeVisible({ timeout: 30_000 });
  await expect(owner.getByText("Set a PIN for offline use")).toHaveCount(0);
  await expect(owner.getByRole("button", { name: "Overview", exact: true })).toHaveCount(0); // the desk has no bar of its own: its views are in the menu
  await openMenu(owner);
  await owner.getByRole("navigation").getByRole("link", { name: "Room status" }).click();
  await expect(owner.getByRole("article", { name: "Room 101" })).toBeVisible();

  // Nothing is kept for opening offline.
  const registrations = await owner.evaluate(async () => (await navigator.serviceWorker.getRegistrations()).length);
  expect(registrations).toBe(0);
});
