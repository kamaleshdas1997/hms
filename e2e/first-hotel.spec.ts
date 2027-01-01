import { execFileSync } from "../tests/exec";
import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { openMenu } from "./menu";

const PASSWORD = "my-own-password-1";
const newEmail = () => `${randomUUID()}@example.com`;

async function logIn(page: Page, email: string, password: string) {
  await page.goto("/login");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Log in" }).click();
}

async function replaceTemporaryPassword(page: Page, temporary: string) {
  await expect(page.getByRole("heading", { name: "Choose your own password" })).toBeVisible();
  // Every other address leads back here until it is done.
  for (const address of ["/", "/hotel", "/hotel/managers", "/admin/hotels"]) {
    await page.goto(address);
    await expect(page).toHaveURL("/change-password");
  }
  await page.getByLabel("Current password").fill(temporary);
  await page.getByLabel("New password", { exact: true }).fill(PASSWORD);
  await page.getByLabel("Repeat new password").fill(PASSWORD);
  await page.getByRole("button", { name: "Save password" }).click();
  await openMenu(page);
  await expect(page.getByRole("button", { name: "Account menu" })).toBeVisible();
  await expect(page).not.toHaveURL("/change-password");
}

const logOut = async (page: Page) => {
  await openMenu(page);
  await page.getByRole("button", { name: "Account menu" }).click();
  await page.getByRole("menuitem", { name: "Log out" }).click();
  await expect(page).toHaveURL("/login");
};
const temporaryPassword = (page: Page) => page.getByTestId("temporary-password").innerText();
const fitsScreen = async (page: Page) =>
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
  ).toBe(true);

test("super user adds a hotel, its owner adds a manager and sets permissions", async ({ page }) => {
  test.setTimeout(90_000);
  const superEmail = newEmail();
  const ownerEmail = newEmail();
  const managerEmail = newEmail();

  const output = execFileSync(
    "npm",
    ["run", "--silent", "user:create-super", "--", superEmail, "App Owner"],
    { encoding: "utf8" },
  );
  const superPassword = output.match(/shown once\): (\S+)/)![1]!;

  await page.goto("/hotel");
  await expect(page).toHaveURL("/login");
  await logIn(page, superEmail, "wrong-password-1");
  await expect(page.getByText("The email or password is not correct.")).toBeVisible();

  await logIn(page, superEmail, superPassword);
  await replaceTemporaryPassword(page, superPassword);
  await expect(page).toHaveURL("/admin/hotels");
  await openMenu(page);
  await page.getByRole("navigation").getByRole("link", { name: "Add a hotel" }).click();
  await page.getByLabel("Hotel name").fill("Sea View");
  await page.getByLabel("Schema name").fill(`e2e_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`);
  await page.getByLabel("Subscription plan").selectOption({ label: "Starter: ₹999 per month" });
  await page.getByLabel("Owner name").fill("Asha");
  await page.getByLabel("Owner email").fill(ownerEmail);
  await fitsScreen(page);
  await page.getByRole("button", { name: "Create hotel" }).click();
  await expect(page.getByRole("heading", { name: "Sea View is ready" })).toBeVisible();
  const ownerPassword = await temporaryPassword(page);
  await page.getByRole("link", { name: "Go to hotels" }).click();
  await expect(page.getByRole("row").filter({ hasText: ownerEmail })).toContainText("Active");
  await fitsScreen(page);
  await logOut(page);

  await logIn(page, ownerEmail, ownerPassword);
  await replaceTemporaryPassword(page, ownerPassword);
  await expect(page).toHaveURL("/hotel");
  await page.goto("/admin/hotels");
  await expect(page.getByText("You do not have access to this page")).toBeVisible();
  await openMenu(page);
  await page.getByRole("link", { name: "Managers", exact: true }).click();
  await page.getByRole("button", { name: "Add a manager" }).click();
  await page.getByLabel("Name").fill("Ravi");
  await page.getByLabel("Email").fill(managerEmail);
  await page.getByRole("button", { name: "Add manager" }).click();
  const managerPassword = await temporaryPassword(page);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("row").filter({ hasText: managerEmail })).toBeVisible();
  await fitsScreen(page);

  await openMenu(page);
  await page.getByRole("link", { name: "Manager permissions" }).click();
  const staff = page.getByRole("switch", { name: "Manager can add or remove managers" });
  await expect(staff).not.toBeChecked();
  await expect(page.getByRole("switch", { name: /revenue and income reports/ })).toHaveCount(0);
  await staff.check();
  await expect(page.getByText("give other people access to this hotel")).toBeVisible();
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByText("Saved.")).toBeVisible();
  await page.reload();
  await expect(staff).toBeChecked();
  await fitsScreen(page);
  await logOut(page);

  await logIn(page, managerEmail, managerPassword);
  await replaceTemporaryPassword(page, managerPassword);
  await openMenu(page);
  await expect(page.getByRole("link", { name: "Managers", exact: true })).toBeVisible();
  await openMenu(page);
  await expect(page.getByRole("link", { name: "Manager permissions" })).toHaveCount(0);
  await page.goto("/hotel/permissions");
  await expect(page.getByText("You do not have access to this page")).toBeVisible();
  await logOut(page);

  await logIn(page, ownerEmail, PASSWORD);
  await openMenu(page);
  await page.getByRole("link", { name: "Manager permissions" }).click();
  await page.getByRole("button", { name: "Reset to default" }).click();
  await page.getByRole("button", { name: "Yes, reset" }).click();
  await expect(page.getByText("Saved.")).toBeVisible();
  await expect(staff).not.toBeChecked();
});
