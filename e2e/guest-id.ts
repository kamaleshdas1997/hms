import { expect, type Locator } from "@playwright/test";

/** A picture of one pixel, the smallest valid PNG: enough for the form to take, shrink and preview. */
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");

/** The ID details a booking now needs for its main guest: a type, a number, one photo, and the guest's agreement. */
export async function fillGuestId(form: Locator, type = "Aadhaar", number = "123456789012"): Promise<void> {
  await form.getByLabel("ID type").selectOption({ label: type });
  await form.getByLabel("ID number").fill(number);
  await form.getByLabel("The guest agrees to the ID photo being kept").check();
  await form.locator('input[type="file"]').first().setInputFiles({ name: "id.png", mimeType: "image/png", buffer: PNG });
  await expect(form.getByRole("list", { name: "ID photos chosen" })).toBeVisible();
}
