import { execFileSync } from "../tests/exec";
import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import { openMenu } from "./menu";

const PASSWORD = "my-own-password-1";
const newEmail = () => `${randomUUID()}@example.com`;

test("the super user changes a hotel's plan, keeps a history, and makes and settles an invoice", async ({ page }, info) => {
  test.setTimeout(120_000);
  const superEmail = newEmail();
  const hotelName = `Plan ${randomUUID().slice(0, 6)}`;
  const output = execFileSync("npm", ["run", "--silent", "user:create-super", "--", superEmail, "App Owner"], { encoding: "utf8" });
  const temporary = output.match(/shown once\): (\S+)/)![1]!;
  await page.goto("/login");
  await page.getByLabel("Email").fill(superEmail);
  await page.getByLabel("Password").fill(temporary);
  await page.getByRole("button", { name: "Log in" }).click();
  await page.getByLabel("Current password").fill(temporary);
  await page.getByLabel("New password", { exact: true }).fill(PASSWORD);
  await page.getByLabel("Repeat new password").fill(PASSWORD);
  await page.getByRole("button", { name: "Save password" }).click();
  await expect(page).not.toHaveURL("/change-password");
  await openMenu(page);
  await expect(page.getByRole("button", { name: "Account menu" })).toBeVisible();

  await page.goto("/admin/hotels/new");
  await page.getByLabel("Hotel name").fill(hotelName);
  await page.getByLabel("Schema name").fill(`e2e_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`);
  await page.getByLabel("Subscription plan").selectOption({ label: "Starter: ₹999 per month" });
  await page.getByLabel("Owner name").fill("Asha");
  await page.getByLabel("Owner email").fill(newEmail());
  await page.getByRole("button", { name: "Create hotel" }).click();
  await expect(page.getByTestId("temporary-password")).toBeVisible();

  await page.goto("/admin/plans");
  await expect(page.getByRole("heading", { name: "Plans and invoices" })).toBeVisible();

  // A plan's limits are data. Only the desktop run edits one, so that the two runs do not race on the same plan.
  if (info.project.name === "desktop") {
    // A plan is edited in a side panel that opens from its card.
    const editEnterprise = async () => {
      const form = page.getByRole("form", { name: "Plan Enterprise" });
      if (!(await form.isVisible())) await page.getByRole("button", { name: "Edit Enterprise" }).click();
      return form;
    };
    const enterprise = await editEnterprise();
    await enterprise.getByLabel("Months of report history (enterprise)").fill("24");
    await enterprise.getByRole("button", { name: "Save Enterprise" }).click();
    await expect(page.getByText("Saved.")).toBeVisible();
    await page.keyboard.press("Escape");
    const months = async () => (await editEnterprise()).getByLabel("Months of report history (enterprise)");
    await expect(async () => { await page.reload(); await expect(await months()).toHaveValue("24", { timeout: 1_000 }); }).toPass({ timeout: 15_000 });
    await (await months()).fill("");
    await page.getByRole("form", { name: "Plan Enterprise" }).getByRole("button", { name: "Save Enterprise" }).click();
    await page.keyboard.press("Escape");
    await expect(async () => { await page.reload(); await expect(await months()).toHaveValue("", { timeout: 1_000 }); }).toPass({ timeout: 15_000 });
    await page.keyboard.press("Escape");
  }

  // Move the hotel to Growth with start and end dates.
  const change = page.getByRole("form", { name: `Change plan of ${hotelName}` });
  await change.getByLabel(`Plan for ${hotelName}`).selectOption({ label: "Growth" });
  await change.getByLabel(`Starts on (${hotelName})`).fill("2027-01-01");
  await change.getByLabel(`Ends on, if it ends (${hotelName})`).fill("2027-12-31");
  await change.getByLabel(`Note (${hotelName})`).fill("Paid for the year");
  await change.getByRole("button", { name: `Change plan of ${hotelName}` }).click();
  const row = page.getByRole("listitem").filter({ hasText: `History of ${hotelName}` });
  await expect(row).toContainText("Growth from 2027-01-01 to 2027-12-31", { timeout: 15_000 });
  await row.getByText(`History of ${hotelName}`).click();
  await expect(row).toContainText("Hotel onboarded");
  await expect(row).toContainText("Paid for the year");

  // An invoice takes the hotel's price as it is now, and is marked paid by hand.
  const make = page.getByRole("form", { name: "Make an invoice" });
  await make.locator("select[name=hotelId]").selectOption({ label: hotelName });
  await make.getByLabel("Period starts").fill("2027-01-01");
  await make.getByLabel("Period ends").fill("2027-01-31");
  await make.getByRole("button", { name: "Make invoice" }).click();
  const invoice = page.getByRole("list", { name: "Invoices" }).getByRole("listitem").filter({ hasText: hotelName });
  await expect(invoice).toContainText("₹2,499, due", { timeout: 15_000 });
  const pay = invoice.getByRole("form", { name: /Mark invoice of .* paid/ });
  await pay.getByLabel(/Paid on/).fill("2027-01-05");
  await pay.getByLabel(/How it was paid/).fill("UTR 998877");
  await pay.getByRole("button", { name: "Mark paid" }).click();
  await expect(invoice).toContainText("₹2,499, paid", { timeout: 15_000 });
  await expect(invoice).toContainText("UTR 998877");
});
