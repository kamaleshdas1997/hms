import type { SupabaseClient } from "@supabase/supabase-js";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { emailSchema, newPasswordSchema } from "@/shared/validation";
import { visitorClient } from "./accounts";
import { recordAudit } from "./audit";
import { withDb } from "./db";
import { AppError } from "./errors";
import { sessions, users } from "./schema";

const LINK_PROBLEM =
  "This link has expired or was already used. Ask for a new one on the login page.";

/**
 * Sends the reset link, if the email has a login. The caller shows the same answer
 * either way, so this does not tell anyone which emails have an account.
 */
export async function requestPasswordReset(typedEmail: string): Promise<void> {
  const email = emailSchema.safeParse(typedEmail);
  if (!email.success) throw new AppError(email.error.issues[0]!.message);

  const { error } = await visitorClient().auth.resetPasswordForEmail(email.data);
  // Too many emails for one person: say nothing, or the answer would show who has a login.
  if (error?.code === "over_email_send_rate_limit" || error?.code === "over_request_rate_limit") {
    return;
  }
  if (error) throw error;
}

/**
 * Uses the one-time link from the email to set a new password, then ends every
 * login of that person, here and on other devices. `supabase` is this browser's client.
 * The link is checked only here, never by opening the page, so mail scanners that
 * open links cannot use it up.
 */
export async function resetPassword(
  supabase: SupabaseClient,
  tokenHash: string,
  next: string,
): Promise<void> {
  const token = z.string().min(1).max(256).safeParse(tokenHash);
  if (!token.success) throw new AppError(LINK_PROBLEM);
  // Checked before the link is used, so a typing mistake does not waste it.
  const password = newPasswordSchema.safeParse(next);
  if (!password.success) throw new AppError(password.error.issues[0]!.message);

  const { data, error: linkError } = await supabase.auth.verifyOtp({
    type: "recovery",
    token_hash: token.data,
  });
  if (linkError || !data.user) throw new AppError(LINK_PROBLEM);
  const userId = data.user.id;

  const { error } = await supabase.auth.updateUser({ password: password.data });
  if (error?.code === "same_password") {
    throw new AppError(
      "That is the same as your current password. Ask for a new link, then choose a different one.",
    );
  }
  if (error?.code === "weak_password") {
    throw new AppError(
      "This password is too easy to guess. Ask for a new link, then choose another one.",
    );
  }
  if (error) throw error;

  // Our own sessions first: they decide who is logged in to the app.
  await withDb({ userId }, async (db) => {
    await db.delete(sessions).where(eq(sessions.userId, userId));
    // They chose this password themselves, so a temporary one no longer applies.
    await db.update(users).set({ mustChangePassword: false }).where(eq(users.id, userId));
    await recordAudit(db, {
      actorId: userId,
      action: "password.reset",
      entityType: "user",
      entityId: userId,
    });
  });
  const { error: signOutError } = await supabase.auth.signOut({ scope: "global" });
  if (signOutError) throw signOutError;
}
