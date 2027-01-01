import { execFileSync } from "../tests/exec";
import { randomUUID } from "node:crypto";
import { expect, test, type Browser, type BrowserContext, type Page } from "@playwright/test";
import { openMenu } from "./menu";
import { addRoomType, addRoomsForm } from "./rooms-ui";
import { fillGuestId } from "./guest-id";

const PASSWORD = "my-own-password-1";
const PIN = "246810";
const newEmail = () => `${randomUUID()}@example.com`;
const TIME_ZONE = "Asia/Kolkata";
const dayOf = (offset: number) => new Date(Date.now() + offset * 86_400_000).toLocaleDateString("en-CA", { timeZone: TIME_ZONE });

async function logIn(page: Page, email: string, password: string, newPassword?: string) {
  await page.goto("/login");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Log in" }).click();
  if (newPassword) {
    await page.getByLabel("Current password").fill(password);
    await page.getByLabel("New password", { exact: true }).fill(newPassword);
    await page.getByLabel("Repeat new password").fill(newPassword);
    await page.getByRole("button", { name: "Save password" }).click();
    await expect(page).not.toHaveURL("/change-password");
  }
  await openMenu(page);
  await expect(page.getByRole("button", { name: "Account menu" })).toBeVisible();
}

/** Opens the front desk, entering the PIN when the device asks for it. */
async function openDesk(page: Page, hotelName: string) {
  await openMenu(page);
  await page.getByRole("navigation").getByRole("link", { name: "Today", exact: true }).click();
  await expect(page).toHaveURL(/\/desk/); // the page being left has a PIN form too: do not type into that one
  const unlock = page.getByRole("button", { name: "Unlock" });
  const heading = page.getByRole("heading", { name: `Front desk: ${hotelName}` });
  await expect(unlock.or(heading)).toBeVisible({ timeout: 20_000 });
  if (await unlock.isVisible()) {
    await page.getByLabel("PIN", { exact: true }).fill(PIN);
    await unlock.click();
  }
  await expect(heading).toBeVisible({ timeout: 20_000 });
  await page.waitForFunction(async () => Boolean(await caches.match("/desk")));
}

/** A front desk device: logged in, PIN set, the desk saved for offline use. */
async function setUpDevice(browser: Browser, ownerEmail: string, hotelName: string, password: string, firstTime: boolean) {
  const context = await browser.newContext();
  const page = await context.newPage();
  await logIn(page, ownerEmail, password, firstTime ? PASSWORD : undefined);
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.goto("/");
  await expect(page.getByText("Set a PIN for offline use")).toBeVisible();
  await page.getByLabel("New PIN (6 digits)").fill(PIN);
  await page.getByLabel("Repeat PIN").fill(PIN);
  await page.getByRole("button", { name: "Save PIN" }).click();
  await expect(page.getByTestId("sync-connection")).toBeVisible();
  await openDesk(page, hotelName);
  return { context, page };
}

/** A whole stay on one device, with no internet: book and pay, check in, check out, and issue the bill. Returns the bill's number. */
async function fullStay(page: Page, context: BrowserContext, guest: string, room: string): Promise<string> {
  await context.setOffline(true);
  await page.getByRole("button", { name: "Bookings", exact: true }).click();
  await page.getByRole("button", { name: "New booking" }).click();
  const form = page.getByRole("form", { name: "New booking" });
  await form.getByLabel("Guest name").fill(guest);
  await form.getByLabel("Phone").fill("98765 00000");
  await form.getByLabel("Check-in date").fill(dayOf(0));
  await form.getByLabel("Checkout date").fill(dayOf(1));
  await form.getByLabel(/^Room \(only/).selectOption({ label: `Room ${room}` });
  await form.getByLabel("Paid now (₹), leave empty for none").fill("2000");
  await fillGuestId(form);
  await form.getByRole("button", { name: "Save booking" }).click();
  await expect(page.getByRole("region", { name: "Bookings" }).getByText(guest, { exact: true })).toBeVisible();

  await page.getByRole("button", { name: "Today", exact: true }).click();
  const today = page.getByRole("region", { name: "Today" });
  await today.getByRole("button", { name: `Check in ${guest}` }).click();
  await today.getByRole("button", { name: `Check out ${guest} early` }).click();
  await page.getByRole("region", { name: `Check out ${guest}` }).getByRole("button", { name: "Confirm checkout" }).click();
  await expect(today.getByRole("button", { name: `Check out ${guest} early` })).toHaveCount(0);

  await page.getByRole("button", { name: "Bookings", exact: true }).click();
  await page.getByRole("region", { name: "Bookings" }).getByRole("button", { name: `Open ${guest}` }).click();
  const bill = page.getByRole("region", { name: "Bill", exact: true });
  await bill.getByRole("button", { name: "Prepare bill" }).click();
  await bill.getByRole("button", { name: "Issue bill" }).click();
  await bill.getByRole("button", { name: "Yes, issue this bill" }).click();
  const heading = bill.getByRole("heading", { name: /^Bill [A-Z]+-\d{4}-\d{6} \(issued\)$/ });
  await expect(heading).toBeVisible();
  return /Bill ([A-Z]+-\d{4}-\d{6})/.exec(await heading.innerText())![1]!;
}

// The PIN and the offline screens are switched off for now (SHOW_OFFLINE), and the unlock screen shows two Unlock buttons. Fixed with them, not deleted.
test.fixme("two devices each run a whole stay offline, then both sync and the totals agree", async ({ browser }) => {
  test.setTimeout(300_000);
  const hotelName = `Two ${randomUUID().slice(0, 6)}`;
  const ownerEmail = newEmail();
  const superEmail = newEmail();
  const output = execFileSync("npm", ["run", "--silent", "user:create-super", "--", superEmail, "App Owner"], { encoding: "utf8" });
  const admin = await (await browser.newContext()).newPage();
  await logIn(admin, superEmail, output.match(/shown once\): (\S+)/)![1]!, PASSWORD);
  await admin.goto("/admin/hotels/new");
  await admin.getByLabel("Hotel name").fill(hotelName);
  await admin.getByLabel("Schema name").fill(`e2e_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`);
  await admin.getByLabel("Subscription plan").selectOption({ label: "Pro: ₹4,999 per month" });
  await admin.getByLabel("Owner name").fill("Asha");
  await admin.getByLabel("Owner email").fill(ownerEmail);
  await admin.getByRole("button", { name: "Create hotel" }).click();
  const temporary = await admin.getByTestId("temporary-password").innerText();

  // The first device sets the hotel up while it is online.
  const first = await setUpDevice(browser, ownerEmail, hotelName, temporary, true);
  await addRoomType(first.page, "Double", "2000");
  for (const room of ["301", "302"]) {
    const one = await addRoomsForm(first.page, "one");
    await one.getByLabel("Room number").fill(room);
    await one.getByRole("button", { name: "Add room" }).click();
    await first.page.keyboard.press("Escape");
    await expect(first.page.getByRole("link", { name: `Open room ${room}` })).toBeVisible();
  }
  await openDesk(first.page, hotelName);
  await first.page.getByRole("button", { name: "Bookings", exact: true }).click();
  await expect(first.page.getByRole("button", { name: "New booking" })).toBeVisible();

  const second = await setUpDevice(browser, ownerEmail, hotelName, PASSWORD, false);
  await second.page.getByRole("button", { name: "Bookings", exact: true }).click();
  await expect(second.page.getByRole("button", { name: "New booking" })).toBeVisible();
  await expect(async () => {
    await second.page.getByRole("button", { name: "New booking" }).click();
    await expect(second.page.getByRole("form", { name: "New booking" }).getByLabel(/^Room \(only/).locator("option", { hasText: "Room 302" })).toHaveCount(1, { timeout: 2_000 });
  }).toPass({ timeout: 30_000 });
  await second.page.getByRole("form", { name: "New booking" }).getByRole("button", { name: "Cancel" }).click().catch(() => {});

  // Each device runs a stay on its own room, with no internet at all.
  const [billOne, billTwo] = [
    await fullStay(first.page, first.context, "Guest One", "301"),
    await fullStay(second.page, second.context, "Guest Two", "302"),
  ];
  expect(billOne).not.toBe(billTwo); // each device numbers bills in its own series

  // Both reconnect.
  for (const d of [first, second]) {
    await d.context.setOffline(false);
    await d.page.evaluate(() => window.dispatchEvent(new Event("focus")));
  }
  for (const d of [first, second]) {
    await expect(d.page.getByText("Not sent to the server yet.")).toHaveCount(0, { timeout: 60_000 });
    await expect(d.page.getByRole("region", { name: "Needs attention" })).toHaveCount(0);
  }

  // The server has both stays: bookings, payments, bills and totals agree. Reports are the owner's, made by the server.
  const owner = await browser.newContext();
  const ownerPage = await owner.newPage();
  await logIn(ownerPage, ownerEmail, PASSWORD);
  const range = `from=${dayOf(-1)}&to=${dayOf(1)}`;
  const report = await (await owner.request.get(`/api/reports?${range}`)).json();
  expect(report.nightsStayed).toBe(2);
  expect(report.revenuePaise).toBe(400_000); // two nights at ₹2,000, GST not registered
  expect(report.received.totalPaise).toBe(400_000);
  expect(report.dues.totalPaise).toBe(0);
  expect(report.bookings.map((b: { guestName: string }) => b.guestName).sort()).toEqual(["Guest One", "Guest Two"]);
  expect(report.bookings.every((b: { status: string }) => b.status === "checked_out")).toBe(true);
  const gst = await (await owner.request.get(`/api/reports?${range}&report=gst`)).json();
  expect(gst.billCount).toBe(2);
  expect(gst.matchesBills).toBe(true);
  expect(JSON.stringify(gst.series)).toContain(billOne.split("-")[0]);
  expect(JSON.stringify(gst.series)).toContain(billTwo.split("-")[0]);

  // Each device now shows both guests, because it downloaded what the other sent.
  for (const d of [first, second]) {
    await d.page.reload();
    const unlock = d.page.getByRole("button", { name: "Unlock" });
    await expect(unlock.or(d.page.getByRole("button", { name: "Bookings", exact: true }))).toBeVisible();
    if (await unlock.isVisible()) {
      await d.page.getByLabel("PIN", { exact: true }).fill(PIN);
      await unlock.click();
    }
    await d.page.getByRole("button", { name: "Bookings", exact: true }).click();
    const list = d.page.getByRole("region", { name: "Bookings" });
    await expect(list.getByText("Guest One", { exact: true })).toBeVisible({ timeout: 30_000 });
    await expect(list.getByText("Guest Two", { exact: true })).toBeVisible({ timeout: 30_000 });
  }
});
