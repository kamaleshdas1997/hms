import { randomInt } from "node:crypto";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { NewPerson } from "@/shared/validation";
import type { Db } from "./db";
import { env } from "./env";
import { AppError } from "./errors";
import { users } from "./schema";

// Accounts in Supabase Auth, which keeps the passwords. Our own users table holds
// the same id with the person's name and access.

const NO_COOKIES = { auth: { persistSession: false, autoRefreshToken: false } };

/** Can do anything in Supabase. Never pass it to a page or a component. */
const adminClient = () =>
  createClient(env("NEXT_SUPABASE_URL"), env("SUPABASE_SECRET_KEY"), NO_COOKIES);

/** Supabase's admin calls, for removing a person's authenticator when they have lost it. Server only. */
export const adminAuth = () => adminClient().auth.admin;

/** A client with no saved login, which acts like a visitor's browser. */
export const visitorClient = (): SupabaseClient =>
  createClient(
    env("NEXT_SUPABASE_URL"),
    env("NEXT_SUPABASE_PUBLISHABLE_KEY"),
    NO_COOKIES,
  );

// No 0/O or 1/l/I, because people read these out and type them by hand.
const LETTERS = "abcdefghjkmnpqrstuvwxyzABCDEFGHJKMNPQRSTUVWXYZ";
const DIGITS = "23456789";

function createTemporaryPassword(): string {
  const pick = (from: string, count: number) =>
    Array.from({ length: count }, () => from[randomInt(from.length)]).join("");
  return `${pick(LETTERS, 5)}${pick(DIGITS, 4)}${pick(LETTERS, 5)}`;
}

export interface NewAccount {
  userId: string;
  /** Show it once. It must be changed at the first login. */
  temporaryPassword: string;
}

/**
 * Creates the login, then runs `save` to store the person in our database. If that
 * fails the login is removed again, because the two systems share no transaction.
 */
export async function withNewAccount<T>(
  email: string,
  emailTaken: string,
  save: (account: NewAccount) => Promise<T>,
): Promise<T> {
  const admin = adminClient().auth.admin;
  const temporaryPassword = createTemporaryPassword();
  const { data, error } = await admin.createUser({
    email,
    password: temporaryPassword,
    email_confirm: true,
  });
  if (error?.code === "email_exists") throw new AppError(emailTaken);
  if (error) throw error;
  const userId = data.user.id;
  try {
    return await save({ userId, temporaryPassword });
  } catch (failure) {
    const undo = await admin.deleteUser(userId);
    if (undo.error) console.error(`Login ${userId} has no user record. Delete it in Supabase.`);
    throw failure;
  }
}

/** Stores the person as someone who must change their password. */
export async function insertPerson(db: Db, userId: string, person: NewPerson): Promise<void> {
  await db.insert(users).values({ id: userId, email: person.email, name: person.name });
}

export async function setTemporaryPassword(userId: string): Promise<string> {
  const temporaryPassword = createTemporaryPassword();
  const { error } = await adminClient().auth.admin.updateUserById(userId, {
    password: temporaryPassword,
  });
  if (error) throw error;
  return temporaryPassword;
}
