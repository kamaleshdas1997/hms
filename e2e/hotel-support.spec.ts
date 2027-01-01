import { execFileSync } from "../tests/exec";
import { randomUUID } from "node:crypto";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { openMenu } from "./menu";

const PASSWORD = "my-own-password-1";
const manage = async (page: Page, hotelName: string): Promise<Locator> => {
  // The side panel stays open after an action, and a second click on its button would find the page behind it hidden.
  if (!(await page.getByRole("dialog").isVisible())) await page.locator("tr").filter({ hasText: hotelName }).getByRole("button", { name: `Manage ${hotelName}` }).click();
  const panel = page.getByRole("dialog");
  await panel.getByRole("tab", { name: "Access" }).click(); // suspend and support are on the Access tab
  return panel;
};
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
  await expect(page.getByRole("button", { name: "Account menu" })).toBeVisible();
}

test("the super user suspends a hotel, opens it for support and reactivates it", async ({ page, browser }) => {
  test.setTimeout(120_000);
  const superEmail = newEmail();
  const ownerEmail = newEmail();
  const hotelName = `Palm ${randomUUID().slice(0, 6)}`;
  const output = execFileSync("npm", ["run", "--silent", "user:create-super", "--", superEmail, "App Owner"], { encoding: "utf8" });
  await logInAndChoosePassword(page, superEmail, output.match(/shown once\): (\S+)/)![1]!);

  await page.goto("/admin/hotels/new");
  await page.getByLabel("Hotel name").fill(hotelName);
  await page.getByLabel("Schema name").fill(`e2e_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`);
  await page.getByLabel("Subscription plan").selectOption({ label: "Starter: ₹999 per month" });
  await page.getByLabel("Owner name").fill("Asha");
  await page.getByLabel("Owner email").fill(ownerEmail);
  await page.getByRole("button", { name: "Create hotel" }).click();
  const ownerPassword = await page.getByTestId("temporary-password").innerText();

  const owner = await (await browser.newContext()).newPage();
  await logInAndChoosePassword(owner, ownerEmail, ownerPassword);
  await expect(owner.getByRole("heading", { name: /^(Good (morning|afternoon|evening)|Hello), / })).toBeVisible();

  await page.goto("/admin/hotels");
  const row = page.locator("tr").filter({ hasText: hotelName });
  const panel = await manage(page, hotelName);
  await panel.getByLabel("Reason (kept in the log)").fill("Unpaid invoice");
  await panel.getByRole("button", { name: "Suspend hotel" }).click();
  await expect(row).toContainText("Suspended");

  await owner.reload();
  await expect(owner.getByRole("heading", { name: `${hotelName} is suspended` })).toBeVisible();
  await expect(owner.getByText("Contact the app owner")).toBeVisible();
  await openMenu(owner);
  await expect(owner.getByRole("link", { name: "Managers" })).toHaveCount(0);

  // Support access needs a real reason.
  const panel2 = await manage(page, hotelName);
  await panel2.getByLabel("Why do you need access?").fill("short");
  await panel2.getByRole("button", { name: "Open for support" }).click();
  await expect(page).toHaveURL("/admin/hotels"); // the browser's own length check stopped it
  await panel2.getByLabel("Why do you need access?").fill("Checking the unpaid invoice with the owner");
  await panel2.getByRole("button", { name: "Open for support" }).click();
  await expect(page).toHaveURL("/hotel");
  await expect(page.getByRole("status").filter({ hasText: "Support access to" })).toContainText(hotelName);
  await expect(page.getByRole("status").filter({ hasText: "Support access to" })).toContainText("Checking the unpaid invoice");
  await openMenu(page);
  await page.getByRole("navigation").getByRole("link", { name: "Managers" }).click();
  await expect(page.getByRole("heading", { name: "Managers" })).toBeVisible();
  await page.getByRole("button", { name: "End support access" }).click();
  await expect(page).toHaveURL("/admin/hotels");
  await expect(page.getByText("Support access to")).toHaveCount(0);
  await page.goto("/hotel/managers");
  await expect(page.getByText("You do not have access to this page")).toBeVisible();

  await page.goto("/admin/hotels");
  const panel3 = await manage(page, hotelName);
  await panel3.getByRole("button", { name: "Reactivate hotel" }).click();
  await expect(row).toContainText("Active");
  await owner.reload();
  await expect(owner.getByRole("heading", { name: /^(Good (morning|afternoon|evening)|Hello), / })).toBeVisible();
});
