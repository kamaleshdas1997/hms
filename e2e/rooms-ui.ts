import { expect, type Locator, type Page } from "@playwright/test";

/** Adds a room type on the Rooms page, where the types are in a side sheet. */
export async function addRoomType(page: Page, name: string, price: string): Promise<void> {
  await page.goto("/hotel/rooms");
  await page.getByRole("button", { name: "Room types" }).click();
  const sheet = page.getByRole("dialog");
  await sheet.getByLabel("Name", { exact: true }).fill(name);
  await sheet.getByLabel("Usual price (₹ per night)").fill(price);
  await sheet.getByRole("button", { name: "Add room type" }).click();
  await expect(page.getByText("Saved.")).toBeVisible();
  await page.goto("/hotel/rooms");
}

/** Opens the Add rooms sheet on its One room or Several rooms tab, and gives back that form. Does nothing if it is open. */
export async function addRoomsForm(page: Page, which: "one" | "many"): Promise<Locator> {
  const form = page.getByRole("form", { name: which === "one" ? "Add a room" : "Add several rooms" });
  // A sheet that was just closed is still on the page while it slides away, so only an open one counts.
  if ((await page.locator('[role="dialog"][data-state="open"]').count()) === 0) {
    await page.locator('[role="dialog"][data-state="closed"]').waitFor({ state: "detached" }).catch(() => {});
    await page.getByRole("button", { name: "Add rooms" }).click();
  }
  await page.getByRole("tab", { name: which === "one" ? "One room" : "Several rooms" }).click();
  return form;
}
