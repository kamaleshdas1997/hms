import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { openMenu } from "./menu";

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
  await openMenu(page);
  await expect(page.getByRole("button", { name: "Log out" })).toBeVisible();
}

test("the owner sets up a room type, adds rooms in bulk, and sees what a room earns", async ({ page, browser }) => {
  test.setTimeout(120_000);
  const superEmail = newEmail();
  const ownerEmail = newEmail();
  const output = execFileSync("npm", ["run", "--silent", "user:create-super", "--", superEmail, "App Owner"], { encoding: "utf8" });
  await logInAndChoosePassword(page, superEmail, output.match(/shown once\): (\S+)/)![1]!);

  await page.goto("/admin/hotels/new");
  await page.getByLabel("Hotel name").fill(`Palm ${randomUUID().slice(0, 6)}`);
  await page.getByLabel("Subscription plan").selectOption({ label: "Starter: ₹999 per month" });
  await page.getByLabel("Owner name").fill("Asha");
  await page.getByLabel("Owner email").fill(ownerEmail);
  await page.getByRole("button", { name: "Create hotel" }).click();
  const temporary = await page.getByTestId("temporary-password").innerText();

  const owner = await (await browser.newContext()).newPage();
  await logInAndChoosePassword(owner, ownerEmail, temporary);

  await owner.goto("/hotel/room-types");
  await owner.getByLabel("Name", { exact: true }).fill("Double");
  await owner.getByLabel("Usual price (₹ per night)").fill("2000");
  await owner.getByRole("button", { name: "Add room type" }).click();
  await expect(owner.getByText("Saved.")).toBeVisible();

  await owner.goto("/hotel/rooms");
  const bulk = owner.getByRole("form", { name: "Add several rooms" });
  await expect(bulk.getByLabel("Price per night (₹)")).toHaveValue("2000");
  await bulk.getByLabel("How many rooms").fill("3");
  await bulk.getByLabel("First room number").fill("101");
  await bulk.getByRole("button", { name: "Preview rooms" }).click();
  await expect(bulk.getByLabel("Number of row 3")).toHaveValue("103");
  await bulk.getByLabel("Number of row 3").fill("101"); // a clash is pointed out, nothing saved
  await expect(bulk.getByText("Used twice here").first()).toBeVisible();
  await bulk.getByLabel("Number of row 3").fill("103");
  await bulk.getByRole("button", { name: "Add 3 rooms" }).click();
  await expect(owner.getByText("Room 103", { exact: true })).toBeVisible();

  await owner.getByRole("link", { name: "Open room 101" }).click();
  await expect(owner.getByRole("heading", { name: "Room 101" })).toBeVisible();
  await owner.getByLabel("Name of the deduction").fill("Booking site");
  await owner.getByLabel("Percentage, or amount in ₹").fill("10");
  await owner.getByRole("button", { name: "Add deduction" }).click();
  await expect(owner.getByText("Booking site (10%)")).toBeVisible();
  await expect(owner.getByRole("cell", { name: "− ₹200" })).toBeVisible();
});
