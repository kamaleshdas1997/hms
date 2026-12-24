import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";

const NEW_PASSWORD = "brand-new-password-7";
const newEmail = () => `${randomUUID()}@example.com`;

function createSuperUser(email: string): string {
  const output = execFileSync(
    "npm",
    ["run", "--silent", "user:create-super", "--", email, "App Owner"],
    { encoding: "utf8" },
  );
  return output.match(/shown once\): (\S+)/)![1]!;
}

async function logIn(page: Page, email: string, password: string) {
  await page.goto("/login");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Log in" }).click();
}

async function resetLink(email: string): Promise<string> {
  const base = process.env.MAILPIT_URL!;
  for (let attempt = 0; attempt < 40; attempt++) {
    const found = await (await fetch(`${base}/api/v1/search?query=${encodeURIComponent(`to:${email}`)}`)).json();
    const id = found.messages?.[0]?.ID;
    if (id) {
      const message = await (await fetch(`${base}/api/v1/message/${id}`)).json();
      const link = /href="([^"]*reset-password[^"]*)"/.exec(message.HTML)?.[1];
      // The email points at the site address in Supabase's settings. Tests run elsewhere.
      if (link) {
        const { pathname, search } = new URL(link.replaceAll("&amp;", "&"));
        return pathname + search;
      }
    }
    await new Promise((done) => setTimeout(done, 250));
  }
  throw new Error(`No reset email arrived for ${email}.`);
}

async function askForLink(page: Page, email: string) {
  await page.goto("/login");
  await page.getByRole("link", { name: "Forgot your password?" }).click();
  await expect(page).toHaveURL("/forgot-password");
  await page.getByLabel("Email").fill(email);
  await page.getByRole("button", { name: "Send the link" }).click();
  await expect(page.getByText("If that email has a login, a link is on its way.")).toBeVisible();
}

test("someone who forgot their password gets a link, and the link works once", async ({ page }) => {
  test.setTimeout(90_000);
  const email = newEmail();
  createSuperUser(email);

  // The answer is the same for an email that has no login.
  await askForLink(page, newEmail());
  await askForLink(page, email);

  const link = await resetLink(email);
  await page.goto(link);
  await expect(page.getByRole("heading", { name: "Choose a new password" })).toBeVisible();
  await page.getByLabel("New password", { exact: true }).fill(NEW_PASSWORD);
  await page.getByLabel("Repeat new password").fill("something-else-123");
  await page.getByRole("button", { name: "Save password" }).click();
  await expect(page.getByText("The two new passwords do not match.")).toBeVisible();

  await page.getByLabel("New password", { exact: true }).fill(NEW_PASSWORD);
  await page.getByLabel("Repeat new password").fill(NEW_PASSWORD);
  await page.getByRole("button", { name: "Save password" }).click();
  await expect(page).toHaveURL("/login?reset=1");
  await expect(page.getByText("Your password is changed.")).toBeVisible();

  await logIn(page, email, NEW_PASSWORD);
  await expect(page).toHaveURL("/admin/hotels"); // the temporary password no longer applies

  await page.context().clearCookies();
  await page.goto(link);
  await page.getByLabel("New password", { exact: true }).fill("a-third-password-9");
  await page.getByLabel("Repeat new password").fill("a-third-password-9");
  await page.getByRole("button", { name: "Save password" }).click();
  await expect(page.getByText("expired or was already used")).toBeVisible();

  await page.goto("/reset-password");
  await expect(page.getByText("This link is not complete.")).toBeVisible();
});

test("a login is locked after 5 wrong passwords", async ({ page }) => {
  test.setTimeout(90_000);
  const email = newEmail();
  const password = createSuperUser(email);
  for (let i = 0; i < 4; i++) {
    await logIn(page, email, "wrong-password-1");
    await expect(page.getByText("The email or password is not correct.")).toBeVisible();
  }
  await logIn(page, email, "wrong-password-1");
  await expect(page.getByText(/Too many wrong passwords\. Try again in 15 minutes/)).toBeVisible();
  await logIn(page, email, password);
  await expect(page.getByText(/Too many wrong passwords/)).toBeVisible();
  await expect(page).toHaveURL("/login");
});
