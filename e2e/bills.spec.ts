import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { openMenu } from "./menu";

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
  await openMenu(page);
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
  await admin.getByLabel("Subscription plan").selectOption({ label: "Pro: ₹4,999 per month" });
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
  await openMenu(page);
  await page.getByRole("navigation").getByRole("link", { name: "Front desk" }).click();
  await expect(page.getByRole("heading", { name: `Front desk: ${hotelName}` })).toBeVisible();
  await page.waitForFunction(async () => Boolean(await caches.match("/desk")));

  await context.setOffline(true);
  await page.getByRole("button", { name: "Bookings", exact: true }).click();
  await page.getByRole("button", { name: "New booking" }).click();
  const form = page.getByRole("form", { name: "New booking" });
  await form.getByLabel("Guest name").fill("Sunita Rao");
  await form.getByLabel("Phone").fill("98765 00000");
  // Within the days a device keeps, so that the booking stays on the device after it syncs.
  const inDays = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);
  await form.getByLabel("Check-in date").fill(inDays(10));
  await form.getByLabel("Checkout date").fill(inDays(12));
  await form.getByLabel(/^Room \(only/).selectOption({ label: "Room 201" });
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
  const print = bill.getByRole("link", { name: /^Open A-\d{4}-000001 to print$/ });
  await expect(print).toBeVisible({ timeout: 20_000 });
  await expect(bill.getByRole("link", { name: /^Download A-\d{4}-000001 PDF$/ })).toHaveAttribute("download", /^bill-A-\d{4}-000001\.pdf$/);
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

  // A credit note needs the internet, because credit notes share one number series.
  const credit = bill.getByRole("region", { name: "Credit notes" });
  const noteForm = credit.getByRole("form", { name: "Issue a credit note" });
  await context.setOffline(true);
  await expect(noteForm.getByRole("alert")).toContainText("need the internet");
  await expect(noteForm.getByRole("button", { name: "Cancel the whole bill" })).toBeDisabled();
  await context.setOffline(false);
  await expect(noteForm.getByRole("alert")).toHaveCount(0);

  // Part of the bill first: the reason is needed, and the bill stays issued.
  await noteForm.getByLabel("Only part of the bill").check();
  await noteForm.getByLabel(/Amount to credit/).fill("1000");
  await noteForm.getByRole("button", { name: "Issue credit note" }).click();
  await expect(noteForm.getByRole("status")).toContainText("Give a reason");
  await noteForm.getByLabel("Reason for the credit note").fill("Guest left a day early");
  await noteForm.getByRole("button", { name: "Issue credit note" }).click();
  await expect(noteForm.getByRole("status")).toContainText(/Credit note CN-\d{4}-000001 issued/);
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(credit.getByText(/^CN-\d{4}-000001: ₹1,000/)).toBeVisible({ timeout: 30_000 });
  await expect(credit.getByRole("link", { name: /^Open CN-\d{4}-000001 to print$/ })).toBeVisible({ timeout: 20_000 });
  await expect(bill.getByRole("heading", { name: /^Bill A-\d{4}-000001 \(issued\)$/ })).toBeVisible();
  await expect(noteForm).toContainText("Still to credit: ₹17,880");

  // The rest of the bill: it is now cancelled, and a corrected bill can be prepared.
  await noteForm.getByLabel("Reason for the credit note").fill("Booking entered with the wrong rate");
  await noteForm.getByRole("button", { name: "Credit the rest of the bill" }).click();
  await expect(credit.getByRole("status")).toContainText(/Credit note CN-\d{4}-000002 issued/);
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  const cancelled = bill.getByRole("region", { name: /^Cancelled bill A-/ });
  await expect(cancelled).toContainText("Cancelled by credit note", { timeout: 30_000 });
  await expect(cancelled.getByText(/^CN-\d{4}-000002: ₹17,880/)).toBeVisible();
  await bill.getByRole("button", { name: "Prepare corrected bill" }).click();
  await expect(bill.getByRole("heading", { name: "Bill (draft)" })).toBeVisible();

  // The owner's reports: made by the server, with the booked stay shown apart from revenue.
  await page.getByRole("button", { name: "Reports", exact: true }).click();
  const reports = page.getByRole("region", { name: "Reports" });
  await reports.getByRole("button", { name: "Financial year" }).click();
  const figures = reports.getByRole("table", { name: "Figures" });
  await expect(figures.getByRole("row", { name: /Booked, not yet stayed/ })).toContainText("₹16,000", { timeout: 30_000 });
  await expect(figures.getByRole("row", { name: /^Revenue/ })).toContainText("₹0"); // booked, not yet stayed
  await expect(figures.getByRole("row", { name: /GST collected \(not income\)/ })).toBeVisible();
  await expect(reports.getByText(/Made .* from what the devices had sent/)).toBeVisible();

  // The GST summary of the same period: the issued bill, the credit notes taken off, and the reminder that it is no return.
  await reports.getByRole("button", { name: "GST summary" }).click();
  const gstSummary = reports.getByRole("region", { name: "GST summary" });
  await expect(gstSummary.getByRole("note")).toContainText("not a GST return", { timeout: 30_000 });
  await expect(gstSummary.getByText(/1 bill issued in this period/)).toBeVisible();
  await expect(gstSummary.getByText("The table adds up to the bills.")).toBeVisible();
  await expect(gstSummary.getByRole("table", { name: "Credit notes taken off" })).toBeVisible();
  await expect(gstSummary.getByRole("region", { name: "Bills by device series" })).toContainText(/Series [A-Z]+, year \d{4}/);

  // The same period as a CSV file for Excel: a byte-order mark first, the notice, and ₹ in the headings.
  const gstFile = await page.request.get((await reports.getByRole("link", { name: /Download GST summary as CSV/ }).getAttribute("href"))!);
  expect(gstFile.status()).toBe(200);
  expect(gstFile.headers()["content-type"]).toContain("text/csv");
  expect(gstFile.headers()["content-disposition"]).toContain("attachment");
  const gstText = (await gstFile.body()).toString("utf8");
  expect(gstText.startsWith("\uFEFF")).toBe(true);
  expect(gstText).toContain("not a GST return");
  expect(gstText).toContain("Taxable value (₹)");

  // Expenses: add, correct, hide, and a new category; the report then shows profit.
  await reports.getByRole("button", { name: "Expenses", exact: true }).click();
  const costs = reports.getByRole("region", { name: "Expenses" });
  await expect(costs.getByRole("list", { name: "Categories" })).toContainText("Electricity", { timeout: 30_000 });
  await costs.getByLabel("Amount (₹)").fill("1500");
  await costs.getByLabel("Note").fill("Power bill");
  await costs.getByRole("button", { name: "Add expense" }).click();
  const costList = costs.getByRole("list", { name: "Expense list" });
  await expect(costList).toContainText("Electricity, ₹1,500");
  await costList.getByRole("button", { name: "Correct" }).click();
  await costs.getByLabel("Amount (₹)").fill("1200");
  await costs.getByRole("button", { name: "Save correction" }).click();
  await expect(costList).toContainText("₹1,200");
  await costs.getByLabel("New category").fill("Guest welcome");
  await costs.getByRole("button", { name: "Add category" }).click();
  await expect(costs.getByRole("list", { name: "Categories" })).toContainText("Guest welcome");
  await reports.getByRole("button", { name: "Income and occupancy" }).click();
  await expect(figures.getByRole("row", { name: /^Expenses/ })).toContainText("₹1,200", { timeout: 30_000 });
  await expect(figures.getByRole("row", { name: /^Profit/ })).toContainText("₹-1,200");
  await reports.getByRole("button", { name: "Expenses", exact: true }).click();
  await costList.getByRole("button", { name: "Hide" }).click();
  await expect(costList).toContainText("(hidden)");
  await reports.getByRole("button", { name: "Income and occupancy" }).click();
  await expect(figures.getByRole("row", { name: /^Expenses/ })).toContainText("₹0", { timeout: 30_000 });

  // Offline, the last report opened can still be seen, with the time it was made.
  await context.setOffline(true);
  await reports.getByRole("button", { name: "Later" }).click();
  await expect(reports.getByRole("alert")).toContainText("offline");
  await expect(reports.getByRole("status").filter({ hasText: "Showing the last report you opened" })).toContainText(/as it was on/);
  await expect(figures.getByRole("row", { name: /Booked, not yet stayed/ })).toContainText("₹16,000");
  await context.setOffline(false);

  // A period with nothing in it says so.
  await reports.getByRole("button", { name: "Later" }).click(); // the year after next
  await expect(reports.getByText("Nothing was stayed, booked or paid in this period.")).toBeVisible({ timeout: 30_000 });

  // The owner sees what the plan allows and how much is used.
  await page.goto("/hotel/plan");
  const use = page.getByRole("table", { name: "Use against the plan" });
  await expect(use.getByRole("row", { name: /^Rooms/ })).toContainText(/\d+ of 100/);
  await expect(use.getByRole("row", { name: /^Export to CSV/ })).toContainText("Included");

  // The owner's history of changes: plain sentences, with filters, for this hotel only.
  await page.goto("/hotel/history");
  const log = page.getByRole("list", { name: "Changes" });
  await expect(log).toContainText("issued a bill");
  await expect(log).toContainText("issued a credit note");
  await page.getByLabel("What was done").selectOption({ label: "issued a credit note" });
  await page.getByRole("button", { name: "Show" }).click();
  await expect(page.getByRole("list", { name: "Changes" })).not.toContainText("issued a bill");
  await expect(page.getByRole("list", { name: "Changes" })).toContainText("issued a credit note");
});
