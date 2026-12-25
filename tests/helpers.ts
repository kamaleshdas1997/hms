import { registerDevice } from "@/server/devices";
import { createHmac, randomUUID } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { Pool } from "pg";
import { afterAll } from "vitest";
import { visitorClient, withNewAccount } from "@/server/accounts";
import { changePassword, findActor, logIn, type Actor } from "@/server/auth";
import { closeDb } from "@/server/db";
import { onboardHotel } from "@/server/hotels";
import { addManager } from "@/server/staff";

/** Skips row-level security. Only for setting up and checking results. */
export const admin = new Pool({
  connectionString: process.env.DIRECT_URL,
  options: "-c search_path=hms",
  max: 2,
});

afterAll(async () => {
  await closeDb();
  await admin.end();
});

export const PASSWORD = "my-own-password-1";
export const newEmail = () => `${randomUUID()}@example.com`;

/** Stands for one browser that this person logged in with. */
export type Browser = SupabaseClient;

export async function logInAs(email: string, password: string): Promise<Browser> {
  const browser = visitorClient();
  await logIn(browser, email, password);
  return browser;
}

export async function actorOf(browser: Browser): Promise<Actor> {
  const actor = await findActor(browser);
  if (!actor) throw new Error("This browser is not logged in.");
  return actor;
}

/** Logs in with a temporary password and replaces it, as a real person would. */
export async function firstLogin(email: string, temporaryPassword: string): Promise<Browser> {
  const browser = await logInAs(email, temporaryPassword);
  await changePassword(browser, await actorOf(browser), temporaryPassword, PASSWORD);
  return browser;
}

export async function createSuperUser(): Promise<Actor> {
  const email = newEmail();
  const password = await withNewAccount(email, "taken", async (account) => {
    await admin.query(
      "insert into users (id, email, name, is_super_user) values ($1, $2, 'Super', true)",
      [account.userId, email],
    );
    return account.temporaryPassword;
  });
  return actorOf(await firstLogin(email, password));
}

export interface TestHotel {
  id: string;
  managerId: string;
  managerBrowser: Browser;
  owner: () => Promise<Actor>;
  manager: () => Promise<Actor>;
}

export async function createHotel(superUser: Actor, name = "Test Hotel"): Promise<TestHotel> {
  const hotel = await onboardHotel(superUser, {
    hotelName: name,
    planCode: "pro",
    owner: { kind: "new", name: "Owner", email: newEmail() },
  });
  const ownerBrowser = await firstLogin(hotel.ownerEmail, hotel.temporaryPassword!);
  const added = await addManager(await actorOf(ownerBrowser), { name: "Manager", email: newEmail() });
  const managerBrowser = await firstLogin(added.email, added.temporaryPassword!);
  return {
    id: hotel.hotelId,
    managerId: (await actorOf(managerBrowser)).userId,
    managerBrowser,
    owner: () => actorOf(ownerBrowser),
    manager: () => actorOf(managerBrowser),
  };
}

/** A registered device for this person and hotel, as the app registers one at first login. */
export async function newDevice(actor: Actor) {
  const deviceId = randomUUID();
  const secret = `secret-${randomUUID()}`;
  await registerDevice(actor, { deviceId, name: "Test phone", secret });
  return { deviceId, deviceSecret: secret };
}

/** The 6-digit code an authenticator app shows for a secret at a moment (RFC 6238: SHA-1, 30 seconds). */
export function totp(secret: string, at = Date.now()): string {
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
