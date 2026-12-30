import "server-only";
import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { cache } from "react";
import { findActor, type Actor } from "./auth";
import { LOGIN_COOKIE } from "./cookies";
import { env } from "./env";
import { AppError, ServerBusyError } from "./errors";

/** Supabase client for this request. It keeps the login in the person's cookies. */
export const getSupabase = cache(async () => {
  const jar = await cookies();
  return createServerClient(
    env("NEXT_SUPABASE_URL"),
    env("NEXT_SUPABASE_PUBLISHABLE_KEY"),
    {
      cookieOptions: LOGIN_COOKIE,
      cookies: {
        getAll: () => jar.getAll(),
        setAll: (changed) => {
          try {
            for (const { name, value, options } of changed) jar.set(name, value, options);
          } catch {
            // Pages cannot set cookies. src/proxy.ts has already saved a renewed login.
          }
        },
      },
    },
  );
});

export const getActor = cache(async (): Promise<Actor | null> => findActor(await getSupabase()));

/** For the change password page only. Everything else uses requireActor. */
export async function requireLogin(): Promise<Actor> {
  return (await getActor()) ?? redirect("/login");
}

/** Every page and server action starts here, except login and change password. */
export async function requireActor(): Promise<Actor> {
  const actor = await requireLogin();
  if (actor.mustChangePassword) redirect("/change-password");
  return actor;
}

export function homeFor(actor: Actor): string {
  if (actor.mustChangePassword) return "/change-password";
  return actor.isSuperUser ? "/admin/hotels" : "/hotel";
}

export type FormState<T = undefined> = { error?: string; done?: T };

/** Turns expected errors into a message for the form. Others reach the error page. */
export async function formResult<T>(work: () => Promise<T>): Promise<FormState<T>> {
  try {
    return { done: await work() };
  } catch (error) {
    if (error instanceof AppError || error instanceof ServerBusyError) return { error: error.message };
    throw error;
  }
}

export function text(form: FormData, field: string): string {
  const value = form.get(field);
  return typeof value === "string" ? value : "";
}
