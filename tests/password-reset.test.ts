import { Pool } from "pg";
import { afterAll, describe, expect, it } from "vitest";
import { setTemporaryPassword, visitorClient } from "@/server/accounts";
import { findActor } from "@/server/auth";
import { requestPasswordReset, resetPassword } from "@/server/password-reset";
import { actorOf, admin, createSuperUser, logInAs, newEmail, PASSWORD } from "./helpers";

// Supabase Auth keeps its lockout figures in its own database, not the one the tests build.
const authDatabase = new URL(process.env.DIRECT_URL!);
authDatabase.pathname = "/postgres";
authDatabase.search = "";
const auth = new Pool({ connectionString: authDatabase.href, max: 2 });
afterAll(() => auth.end());

const LOCKED = /Too many wrong passwords\. Try again in 15 minutes/;
const WRONG = "The email or password is not correct.";
const NEW_PASSWORD = "brand-new-password-7";

async function wrongPasswords(email: string, times: number) {
  for (let i = 0; i < times; i++) await logInAs(email, "wrong-password-1").catch(() => {});
}

describe("lockout after wrong passwords", () => {
  it("locks the login after 5 wrong passwords, and refuses even the right one", async () => {
    const { email } = await createSuperUser();
    await wrongPasswords(email, 4);
    await expect(logInAs(email, "wrong-password-1")).rejects.toThrow(LOCKED);
    await expect(logInAs(email, PASSWORD)).rejects.toThrow(LOCKED);
  });

  it("holds when Supabase is called directly, without the app", async () => {
    const { email } = await createSuperUser();
    const direct = visitorClient();
    for (let i = 0; i < 5; i++) {
      await direct.auth.signInWithPassword({ email, password: "wrong-password-1" });
    }
    const { data, error } = await direct.auth.signInWithPassword({ email, password: PASSWORD });
    expect(data.session).toBeNull();
    expect(error?.message).toMatch(LOCKED);
  });

  it("does not lock a login that makes a few slips between right passwords", async () => {
    const { email } = await createSuperUser();
    for (let round = 0; round < 3; round++) {
      await wrongPasswords(email, 4);
      await expect(logInAs(email, PASSWORD)).resolves.toBeTruthy();
    }
  });

  it("ends by itself after the lock time, and old slips stop counting", async () => {
    const { email, userId } = await createSuperUser();
    await wrongPasswords(email, 5);
    await expect(logInAs(email, PASSWORD)).rejects.toThrow(LOCKED);
    await auth.query(
      "update hms.login_attempts set locked_until = now() - interval '1 second' where user_id = $1",
      [userId],
    );
    await expect(logInAs(email, PASSWORD)).resolves.toBeTruthy();

    await wrongPasswords(email, 4);
    await auth.query(
      "update hms.login_attempts set last_failed_at = now() - interval '16 minutes' where user_id = $1",
      [userId],
    );
    await wrongPasswords(email, 4);
    await expect(logInAs(email, PASSWORD)).resolves.toBeTruthy();
  });

  it("lasts 15 minutes from the failed attempt and is not extended by more attempts", async () => {
    const { email, userId } = await createSuperUser();
    await wrongPasswords(email, 5);
    const lockedUntil = async () =>
      (await auth.query("select locked_until from hms.login_attempts where user_id = $1", [userId]))
        .rows[0].locked_until.getTime();
    const first = await lockedUntil();
    await wrongPasswords(email, 3);
    expect(await lockedUntil()).toBe(first);
    const minutes = (first - Date.now()) / 60_000;
    expect(minutes).toBeGreaterThan(14);
    expect(minutes).toBeLessThanOrEqual(15);
  });

  it("is lifted by a new password set by an administrator", async () => {
    const { email, userId } = await createSuperUser();
    await wrongPasswords(email, 5);
    await expect(logInAs(email, PASSWORD)).rejects.toThrow(LOCKED);
    const temporary = await setTemporaryPassword(userId);
    await expect(logInAs(email, temporary)).resolves.toBeTruthy();
  });

  it("takes both numbers from the settings table", async () => {
    const run = async (max: number, minutes: number, wrong: number) => {
      const client = await auth.connect();
      try {
        await client.query("begin");
        await client.query("update hms.security_settings set max_failed_logins = $1, lockout_minutes = $2", [max, minutes]);
        const { rows } = await client.query("select id from auth.users limit 1");
        let answer;
        for (let i = 0; i < wrong; i++) {
          answer = (
            await client.query("select hms.auth_password_attempt($1::jsonb) as r", [
              JSON.stringify({ user_id: rows[0].id, valid: false }),
            ])
          ).rows[0].r;
        }
        return answer;
      } finally {
        await client.query("rollback"); // nothing stays: other tests share these settings
        client.release();
      }
    };
    expect(await run(2, 45, 1)).toEqual({ decision: "continue" });
    expect(await run(2, 45, 2)).toMatchObject({
      decision: "reject",
      message: expect.stringContaining("45 minutes"),
    });
    expect(await run(1, 15, 1)).toMatchObject({ decision: "reject" });
  });

  it("records the refused attempts in the audit log", async () => {
    const { email, userId } = await createSuperUser();
    await wrongPasswords(email, 6);
    const { rows } = await admin.query(
      "select count(*)::int as n from audit_log where action = 'login.failed' and entity_id = $1",
      [userId],
    );
    expect(rows[0].n).toBe(6);
  });

  it("cannot be called or read by the app's own database login", async () => {
    const { rows } = await admin.query(
      `select has_function_privilege('hms_app', 'hms.auth_password_attempt(jsonb)', 'execute') as run,
              has_table_privilege('hms_app', 'hms.login_attempts', 'select') as read`,
    );
    expect(rows[0]).toEqual({ run: false, read: false });
    const hook = await auth.query(
      `select has_function_privilege('anon', 'hms.auth_password_attempt(jsonb)', 'execute') as anon,
              has_function_privilege('authenticated', 'hms.auth_password_attempt(jsonb)', 'execute') as logged_in,
              has_function_privilege('supabase_auth_admin', 'hms.auth_password_attempt(jsonb)', 'execute') as auth`,
    );
    expect(hook.rows[0]).toEqual({ anon: false, logged_in: false, auth: true });
  });
});

/** The newest email to this address, from the local mail catcher. */
async function resetLink(email: string): Promise<URL> {
  const base = process.env.MAILPIT_URL!;
  for (let attempt = 0; attempt < 40; attempt++) {
    const found = await (await fetch(`${base}/api/v1/search?query=${encodeURIComponent(`to:${email}`)}`)).json();
    const id = found.messages?.[0]?.ID;
    if (id) {
      const message = await (await fetch(`${base}/api/v1/message/${id}`)).json();
      const link = /href="([^"]*reset-password[^"]*)"/.exec(message.HTML)?.[1];
      if (link) return new URL(link.replaceAll("&amp;", "&"));
    }
    await new Promise((done) => setTimeout(done, 250));
  }
  throw new Error(`No reset email arrived for ${email}.`);
}

async function mailCount(email: string): Promise<number> {
  const base = process.env.MAILPIT_URL!;
  const found = await (await fetch(`${base}/api/v1/search?query=${encodeURIComponent(`to:${email}`)}`)).json();
  return found.messages_count ?? 0;
}

describe("password reset by email", () => {
  it("sends a link that sets a new password and works only once", async () => {
    const { email } = await createSuperUser();
    await requestPasswordReset(email);
    const link = await resetLink(email);
    expect(link.pathname).toBe("/reset-password");
    const token = link.searchParams.get("token_hash")!;

    await resetPassword(visitorClient(), token, NEW_PASSWORD);
    await expect(logInAs(email, PASSWORD)).rejects.toThrow(WRONG);
    await expect(logInAs(email, NEW_PASSWORD)).resolves.toBeTruthy();
    await expect(resetPassword(visitorClient(), token, "another-password-8")).rejects.toThrow(
      /expired or was already used/,
    );
    await expect(logInAs(email, NEW_PASSWORD)).resolves.toBeTruthy(); // unchanged
  });

  it("ends every existing login of that person", async () => {
    const { email } = await createSuperUser();
    const phone = await logInAs(email, PASSWORD);
    const desktop = await logInAs(email, PASSWORD);
    expect(await findActor(phone)).not.toBeNull();

    await requestPasswordReset(email);
    const token = (await resetLink(email)).searchParams.get("token_hash")!;
    const reset = visitorClient();
    await resetPassword(reset, token, NEW_PASSWORD);

    expect(await findActor(phone)).toBeNull();
    expect(await findActor(desktop)).toBeNull();
    expect(await findActor(reset)).toBeNull();
    const { userId } = await actorOf(await logInAs(email, NEW_PASSWORD));
    const { rows } = await admin.query("select count(*)::int as n from sessions where user_id = $1", [userId]);
    expect(rows[0].n).toBe(1); // only the login just made
    const audit = await admin.query(
      "select count(*)::int as n from audit_log where action = 'password.reset' and entity_id = $1",
      [userId],
    );
    expect(audit.rows[0].n).toBe(1);
  });

  it("ends a temporary password, and a lock", async () => {
    const { email, userId } = await createSuperUser();
    await admin.query("update users set must_change_password = true where id = $1", [userId]);
    await wrongPasswords(email, 5);
    await expect(logInAs(email, PASSWORD)).rejects.toThrow(LOCKED);

    await requestPasswordReset(email);
    await resetPassword(visitorClient(), (await resetLink(email)).searchParams.get("token_hash")!, NEW_PASSWORD);
    expect(await actorOf(await logInAs(email, NEW_PASSWORD))).toMatchObject({ mustChangePassword: false });
  });

  it("keeps the link when the new password is not acceptable", async () => {
    const { email } = await createSuperUser();
    await requestPasswordReset(email);
    const token = (await resetLink(email)).searchParams.get("token_hash")!;
    await expect(resetPassword(visitorClient(), token, "short1")).rejects.toThrow("at least 10");
    await expect(resetPassword(visitorClient(), token, "only-letters-here")).rejects.toThrow("a number");
    await expect(resetPassword(visitorClient(), token, NEW_PASSWORD)).resolves.toBeUndefined();
  });

  it("refuses a made-up or empty link", async () => {
    await expect(resetPassword(visitorClient(), "not-a-real-token", NEW_PASSWORD)).rejects.toThrow(
      /expired or was already used/,
    );
    await expect(resetPassword(visitorClient(), "", NEW_PASSWORD)).rejects.toThrow(/expired or was already used/);
  });

  it("answers the same for an email with no login, and sends nothing", async () => {
    const stranger = newEmail();
    await expect(requestPasswordReset(stranger)).resolves.toBeUndefined();
    await new Promise((done) => setTimeout(done, 1500));
    expect(await mailCount(stranger)).toBe(0);
    await expect(requestPasswordReset("not an email")).rejects.toThrow("valid email");
  });

  it("does not say when too many emails were asked for", async () => {
    const { email } = await createSuperUser();
    await requestPasswordReset(email);
    await expect(requestPasswordReset(email)).resolves.toBeUndefined(); // inside the minimum gap
  });
});
