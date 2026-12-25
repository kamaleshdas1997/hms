import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";

const PASSWORD = "my-own-password-1";
const PIN = "246810";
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

test("a GST bill starts with GST on, and taking it off needs a reason and leaves who and why", async ({ page, browser, context }) => {
  test.setTimeout(180_000);
  const hotelName = `Bill ${randomUUID().slice(0, 6)}`;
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

  await logInAndChoosePassword(page, ownerEmail, temporary);
  await page.goto("/hotel/room-types");
  await page.getByLabel("Name", { exact: true }).fill("Suite");
  await page.getByLabel("Usual price (₹ per night)").fill("8000");
  await page.getByRole("button", { name: "Add room type" }).click();
  await expect(page.getByText("Saved.")).toBeVisible();
  await page.goto("/hotel/rooms");
  const one = page.getByRole("form", { name: "Add a room" });
  await one.getByLabel("Room number").fill("201");
  await one.getByRole("button", { name: "Add room" }).click();
  await expect(page.getByText("Room 201", { exact: true })).toBeVisible();
  await page.goto("/hotel/settings");
  const details = page.getByRole("form", { name: "Hotel details" });
  await details.getByLabel("The hotel is registered for GST").check();
  await details.getByLabel("GSTIN").fill("29ABCDE1234F1Z5");
  await details.getByLabel("State").selectOption("Karnataka");
  await details.getByRole("button", { name: "Save details" }).click();
  await expect(async () => {
    await page.reload();
    await expect(page.getByRole("form", { name: "Hotel details" }).getByLabel("GSTIN")).toHaveValue("29ABCDE1234F1Z5");
  }).toPass({ timeout: 30_000 });

  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.goto("/");
  await expect(page.getByText("Set a PIN for offline use")).toBeVisible();
  await page.getByLabel("New PIN (6 digits)").fill(PIN);
  await page.getByLabel("Repeat PIN").fill(PIN);
  await page.getByRole("button", { name: "Save PIN" }).click();
  await expect(page.getByTestId("sync-connection")).toBeVisible();
  await page.getByRole("navigation").getByRole("link", { name: "Front desk" }).click();
  await expect(page.getByRole("heading", { name: `Front desk: ${hotelName}` })).toBeVisible();
  await page.waitForFunction(async () => Boolean(await caches.match("/desk")));

  await context.setOffline(true);
  await page.getByRole("button", { name: "Bookings", exact: true }).click();
  await page.getByRole("button", { name: "New booking" }).click();
  const form = page.getByRole("form", { name: "New booking" });
  await form.getByLabel("Guest name").fill("Sunita Rao");
  await form.getByLabel("Phone").fill("98765 00000");
  await form.getByLabel("Check-in date").fill("2031-06-10");
  await form.getByLabel("Checkout date").fill("2031-06-12");
  await form.getByLabel(/Room/).selectOption({ label: "Room 201" });
  await form.getByRole("button", { name: "Save booking" }).click();
  const list = page.getByRole("region", { name: "Bookings" });
  await list.getByRole("button", { name: "Open Sunita Rao" }).click();

  const bill = page.getByRole("region", { name: "Bill", exact: true });
  await bill.getByRole("button", { name: "Prepare bill" }).click();
  const gst = bill.getByLabel("Charge GST on this bill");
  await expect(gst).toBeChecked(); // ticked by default
  await expect(bill.getByRole("row", { name: /CGST/ })).toBeVisible();
  await expect(bill.getByRole("row", { name: /SGST/ })).toBeVisible();
  await expect(bill.getByRole("row", { name: /Bill total/ })).toContainText("₹18,880"); // 2 nights of ₹8,000 at the 18% rate that suits prices above ₹7,500
  await expect(bill.getByRole("row", { name: /Balance due/ })).toContainText("₹18,880");

  await gst.click();
  const untick = bill.getByRole("form", { name: "Take GST off this bill" });
  await expect(untick).toContainText("does not remove the legal duty to pay it");
  await untick.getByRole("button", { name: "Take GST off" }).click();
  await expect(bill.getByRole("alert").first()).toContainText("Give a reason"); // refused without a reason
  await untick.getByLabel("Why is GST being taken off?").fill("Government guest");
  await untick.getByRole("button", { name: "Take GST off" }).click();
  await expect(bill.getByRole("row", { name: /Bill total/ })).toContainText("₹16,000");
  await expect(bill.getByRole("row", { name: /CGST/ })).toHaveCount(0);
  await expect(bill).toContainText("GST was taken off by Asha");
  await expect(bill).toContainText("Reason: Government guest");

  await gst.click();
  await expect(bill.getByRole("row", { name: /Bill total/ })).toContainText("₹18,880");

  // Issuing, still offline: the bill takes the next number of this device's own series and becomes final.
  await bill.getByRole("button", { name: "Issue bill" }).click();
  await expect(bill.getByRole("group", { name: "Issue this bill" })).toContainText("An issued bill is final");
  await bill.getByRole("button", { name: "Yes, issue this bill" }).click();
  await expect(bill.getByRole("heading", { name: /^Bill A-\d{4}-000001 \(issued\)$/ })).toBeVisible();
  await expect(bill).toContainText("An issued bill is final and cannot be changed");
  await expect(gst).toBeDisabled();
  await expect(bill.getByRole("button", { name: "Issue bill" })).toHaveCount(0);
  await expect(bill.getByRole("button", { name: "Throw away this draft" })).toHaveCount(0);
  await expect(bill.getByRole("row", { name: /Bill total/ })).toContainText("₹18,880");

  // The PDF is made on the device, offline, and is a real PDF to open, print or download.
  const print = bill.getByRole("link", { name: "Open to print" });
  await expect(print).toBeVisible({ timeout: 20_000 });
  await expect(bill.getByRole("link", { name: "Download PDF" })).toHaveAttribute("download", /^bill-A-\d{4}-000001\.pdf$/);
  const head = await page.evaluate(async (url) => {
    const bytes = new Uint8Array(await (await fetch(url)).arrayBuffer());
    return { start: String.fromCharCode(...bytes.slice(0, 5)), size: bytes.length };
  }, (await print.getAttribute("href"))!);
  expect(head.start).toBe("%PDF-");
  expect(head.size).toBeGreaterThan(5_000);

  // Back online, the bill reaches the server, which agrees with its GST and keeps its number.
  await context.setOffline(false);
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(bill.getByText("Not sent to the server yet.")).toHaveCount(0, { timeout: 30_000 });
  await expect(bill.getByRole("alert")).toHaveCount(0);
  await expect(page.getByRole("region", { name: "Needs attention" })).toHaveCount(0);
});
