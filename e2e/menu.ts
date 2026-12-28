import { expect, type Page } from "@playwright/test";

/**
 * On a phone the menu is closed behind the More button in the bottom bar, so most links and the Log out button are hidden
 * until it is opened. On a larger screen the menu is always open and this does nothing. It stays open until the page changes.
 */
export async function openMenu(page: Page): Promise<void> {
  const toggle = page.getByTestId("more-menu"); // by test id, because role queries skip it while it is hidden on a wide screen
  await toggle.waitFor({ state: "attached" });
  if (!(await toggle.isVisible())) return;
  // The button is on the page before the page has loaded its script, so click again until it takes effect.
  await expect(async () => {
    if ((await toggle.getAttribute("aria-expanded")) !== "true") await toggle.click();
    await expect(toggle).toHaveAttribute("aria-expanded", "true", { timeout: 1000 });
  }).toPass();
}
