import { execFileSync } from "node:child_process";
import { createHmac, randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import { openMenu } from "./menu";

const PASSWORD = "my-own-password-1";

/** The 6-digit code an authenticator app shows (RFC 6238). */
function totp(secret: string, at = Date.now()): string {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  const bits = [...secret.replace(/=+$/, "")].map((c) => alphabet.indexOf(c).toString(2).padStart(5, "0")).join("");
  const key = Buffer.from(bits.match(/.{8}/g)!.map((b) => parseInt(b, 2)));
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(at / 30_000)));
  const h = createHmac("sha1", key).update(counter).digest();
  const o = h[19]! & 15;
  const n = ((h[o]! & 0x7f) << 24) | (h[o + 1]! << 16) | (h[o + 2]! << 8) | h[o + 3]!;
  return String(n % 1_000_000).padStart(6, "0");
}

test("a person switches on two-step login, logs in with a code, sees recovery codes, and switches it off", async ({ page }) => {
  test.setTimeout(120_000);
  const email = `${randomUUID()}@example.com`;
  const output = execFileSync("npm", ["run", "--silent", "user:create-super", "--", email, "App Owner"], { encoding: "utf8" });
  const temporary = output.match(/shown once\): (\S+)/)![1]!;
  await page.goto("/login");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(temporary);
  await page.getByRole("button", { name: "Log in" }).click();
  await page.getByLabel("Current password").fill(temporary);
  await page.getByLabel("New password", { exact: true }).fill(PASSWORD);
  await page.getByLabel("Repeat new password").fill(PASSWORD);
  await page.getByRole("button", { name: "Save password" }).click();
  await expect(page).not.toHaveURL("/change-password");

  await page.goto("/account/security");
  await page.getByRole("button", { name: "Switch on two-step login" }).click();
  await expect(page.getByAltText("QR code for your authenticator app")).toBeVisible();
  const secret = (await page.locator("code").first().innerText()).trim();
  await page.getByLabel("6-digit code").fill(totp(secret));
  await page.getByRole("button", { name: "Confirm and switch on" }).click();
  const list = page.getByRole("list", { name: "Recovery codes list" });
  await expect(list).toBeVisible();
  const recovery = (await list.locator("code").first().innerText()).trim();

  // Log in again: the password alone is not enough.
  await page.context().clearCookies();
  await page.goto("/login");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Log in" }).click();
  await expect(page.getByRole("heading", { name: "Enter your code" })).toBeVisible();
  await page.getByLabel("6-digit code from your authenticator app").fill("000000");
  await page.getByRole("button", { name: "Log in" }).click();
  await expect(page.getByText("not right")).toBeVisible();
  await page.getByLabel("6-digit code from your authenticator app").fill(totp(secret, Date.now() + 30_000));
  await page.getByRole("button", { name: "Log in" }).click();
  await openMenu(page);
  await expect(page.getByRole("button", { name: "Log out" })).toBeVisible();

  // Switch it off with the password and a current code.
  await page.goto("/account/security");
  await page.getByRole("form", { name: "Switch off two-step login" }).getByLabel("Your password").fill(PASSWORD);
  await page.getByRole("form", { name: "Switch off two-step login" }).getByLabel("Current 6-digit code").fill(totp(secret, Date.now() - 30_000));
  await page.getByRole("button", { name: "Switch off two-step login" }).click();
  await expect(page.getByRole("button", { name: "Switch on two-step login" })).toBeVisible();
  expect(recovery).toMatch(/^[a-z0-9]{5}-[a-z0-9]{5}$/i);
});
