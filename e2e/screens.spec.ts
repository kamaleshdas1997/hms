// Takes pictures of the real pages, for looking at the design, and checks each page with axe for WCAG 2 A and AA problems.
// Run with: npx playwright test e2e/screens.spec.ts
import { execFileSync } from "../tests/exec";
import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { openMenu } from "./menu";
import { addRoomType, addRoomsForm } from "./rooms-ui";
import { fillGuestId } from "./guest-id";

const PASSWORD = "my-own-password-1";
const PIN = "246810";
const DIR = process.env.SHOTS ?? "test-results/screens";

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

test("pictures of the pages", async ({ page, browser }, info) => {
  test.setTimeout(240_000);
  mkdirSync(DIR, { recursive: true });
  const problems: string[] = [];
  const shot = async (p: Page, name: string) => {
    await p.waitForTimeout(400);
    const found = await new AxeBuilder({ page: p }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
    // Nothing makes the page wider than the screen, so nobody has to scroll sideways.
    if (await p.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)) problems.push(`${info.project.name} ${name}: the page scrolls sideways`);
    for (const v of found.violations) problems.push(`${info.project.name} ${name}: ${v.id} (${v.nodes.length}) ${v.nodes[0]?.target.join(" ")}`);
    await p.screenshot({ path: `${DIR}/${info.project.name}-${name}.png`, fullPage: true });
  };
  const hotelName = `Sample ${randomUUID().slice(0, 4)}`;
  const ownerEmail = `${randomUUID()}@example.com`;
  const superEmail = `${randomUUID()}@example.com`;

  await page.goto("/login");
  await shot(page, "01-login");
  await page.goto("/forgot-password");
  await shot(page, "02-forgot");

  const output = execFileSync("npm", ["run", "--silent", "user:create-super", "--", superEmail, "App Owner"], { encoding: "utf8" });
  const admin = await (await browser.newContext({ ...info.project.use })).newPage();
  await admin.goto("/login");
  await admin.getByLabel("Email").fill(superEmail);
  await admin.getByLabel("Password").fill(output.match(/shown once\): (\S+)/)![1]!);
  await admin.getByRole("button", { name: "Log in" }).click();
  await shot(admin, "03-change-password");
  await admin.getByLabel("Current password").fill(output.match(/shown once\): (\S+)/)![1]!);
  await admin.getByLabel("New password", { exact: true }).fill(PASSWORD);
  await admin.getByLabel("Repeat new password").fill(PASSWORD);
  await admin.getByRole("button", { name: "Save password" }).click();
  await expect(admin).not.toHaveURL("/change-password");
  await shot(admin, "04-admin-hotels");
  await admin.goto("/admin/hotels/new");
  await shot(admin, "05-admin-new-hotel");
  await admin.getByLabel("Hotel name").fill(hotelName);
  await admin.getByLabel("Schema name").fill(`e2e_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`);
  await admin.getByLabel("Subscription plan").selectOption({ label: "Starter: ₹999 per month" });
  await admin.getByLabel("Owner name").fill("Asha");
  await admin.getByLabel("Owner email").fill(ownerEmail);
  await admin.getByRole("button", { name: "Create hotel" }).click();
  const temporary = await admin.getByTestId("temporary-password").innerText();
  await shot(admin, "06-admin-hotel-created");
  await admin.goto("/admin/plans");
  await shot(admin, "07-admin-plans");
  await admin.goto("/admin/permissions");
  await shot(admin, "08-admin-permissions");
  await admin.goto("/account/security");
  await shot(admin, "09-two-step");

  await logInAndChoosePassword(page, ownerEmail, temporary);
  await shot(page, "10-hotel-home");
  await addRoomType(page, "Double", "2000");
  await shot(page, "11-room-types");
  await page.goto("/hotel/rooms");
  for (const n of ["101", "102", "103"]) {
    const one = await addRoomsForm(page, "one");
    await one.getByLabel("Room number").fill(n);
    await one.getByRole("button", { name: "Add room" }).click();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("link", { name: `Open room ${n}` })).toBeVisible();
  }
  await shot(page, "12-rooms");
  await page.goto("/hotel/settings");
  await shot(page, "13-hotel-settings");
  await page.goto("/hotel/devices");
  await shot(page, "14-devices");
  await page.goto("/hotel/managers");
  await shot(page, "15-managers");
  await page.goto("/hotel/permissions");
  await shot(page, "16-manager-permissions");
  await page.goto("/hotel/history");
  await shot(page, "17-history");
  await page.goto("/hotel/plan");
  await shot(page, "18-plan");

  await page.goto("/hotel");
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.reload();
  await expect(page.getByText("Set a PIN for offline use")).toBeVisible();
  await shot(page, "19-set-pin");
  await page.getByLabel("New PIN (6 digits)").fill(PIN);
  await page.getByLabel("Repeat PIN").fill(PIN);
  await page.getByRole("button", { name: "Save PIN" }).click();
  await expect(page.getByTestId("sync-connection")).toBeVisible();
  await openMenu(page);
  await page.getByRole("navigation").getByRole("link", { name: "Today", exact: true }).click();
  await expect(page.getByRole("heading", { name: `Front desk: ${hotelName}` })).toBeVisible();
  await shot(page, "20-desk-today-empty");

  await page.getByRole("button", { name: "Bookings", exact: true }).click();
  await page.getByRole("button", { name: "New booking" }).click();
  const form = page.getByRole("form", { name: "New booking" });
  await shot(page, "21-new-booking");
  const today = new Date();
  const iso = (d: number) => new Date(today.getTime() + d * 86400000).toISOString().slice(0, 10);
  await form.getByLabel("Guest name").fill("Ravi Kumar");
  await form.getByLabel("Phone").fill("98765 43210");
  await form.getByLabel("Check-in date").fill(iso(0));
  await form.getByLabel("Checkout date").fill(iso(2));
  await form.getByLabel("Room type").selectOption({ index: 1 });
  await form.getByLabel(/^Room \(only/).selectOption({ label: "Room 101" });
  await form.getByLabel("Paid now (₹), leave empty for none").fill("1000");
  await fillGuestId(form);
  await form.getByRole("button", { name: "Save booking" }).click();
  const list = page.getByRole("region", { name: "Bookings" });
  await expect(list.getByText("Ravi Kumar", { exact: true })).toBeVisible();
  await shot(page, "22-bookings-list");
  await list.getByRole("button", { name: "Open Ravi Kumar" }).click();
  await shot(page, "23-booking-details");
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.screenshot({ path: `${DIR}/${info.project.name}-23b-booking-top.png` });
  await page.getByRole("button", { name: "Today", exact: true }).click();
  await shot(page, "24-desk-today");
  await page.getByRole("button", { name: "Calendar", exact: true }).click();
  await shot(page, "25-calendar");
  await page.getByRole("button", { name: "Reports", exact: true }).click();
  await shot(page, "26-reports");
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.screenshot({ path: `${DIR}/${info.project.name}-26b-reports-top.png` });
  expect(problems).toEqual([]);
});
