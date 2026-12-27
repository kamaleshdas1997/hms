import { expect, type Page } from "@playwright/test";

/**
 * On a phone the menu is closed behind a Menu button, so links and the Log out button are hidden until it is opened.
 * On a larger screen the menu is always open and this does nothing. It stays open until the page changes.
 */
export async function openMenu(page: Page): Promise<void> {
  // Found by its class, because its name changes from Menu to Close when it is open.
  const toggle = page.locator("button.menu-toggle");
  await toggle.waitFor({ state: "attached" });
  if (!(await toggle.isVisible())) return;
  // The button is on the page before the page has loaded its script, so click again until it takes effect.
  await expect(async () => {
    if ((await toggle.getAttribute("aria-expanded")) !== "true") await toggle.click();
    await expect(toggle).toHaveAttribute("aria-expanded", "true", { timeout: 1000 });
  }).toPass();
}
