import { registerDevice } from "@/server/devices";
import { createHmac, randomUUID } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { sql } from "drizzle-orm";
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

const schemas = new Map<string, string>();

/** The name of a hotel's own schema. */
export async function schemaOf(hotelId: string): Promise<string> {
  const known = schemas.get(hotelId);
  if (known) return known;
  const { rows } = await admin.query("select schema_name from hotels where id = $1", [hotelId]);
  if (!rows[0]) throw new Error(`No hotel ${hotelId}`);
  schemas.set(hotelId, rows[0].schema_name);
  return rows[0].schema_name as string;
}

/**
 * Like `admin`, but for the tables of one hotel: its schema is the search path, so `bookings` means that hotel's bookings. Skips row-level
 * security. Only for setting up and checking results.
 */
export function inHotel(hotel: string | { id: string }) {
  const id = typeof hotel === "string" ? hotel : hotel.id;
  return {
    async query(text: string, params?: unknown[]) {
      const client = await admin.connect();
      try {
        await client.query(`select set_config('search_path', $1, false)`, [`${await schemaOf(id)}, hms`]);
        return await client.query(text, params);
      } finally {
        await client.query("reset search_path").catch(() => {});
        client.release();
      }
    },
  };
}

let counter = 0;
/** A schema name that no other test hotel has: lowercase letters, digits and underscores. */
export const newSchemaName = () => `t_${Date.now().toString(36)}_${(counter++).toString(36)}_${Math.random().toString(36).slice(2, 6)}`;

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
  /** The hotel's own schema in the database. */
  schema: string;
  managerId: string;
  managerBrowser: Browser;
  owner: () => Promise<Actor>;
  manager: () => Promise<Actor>;
}

export async function createHotel(superUser: Actor, name = "Test Hotel"): Promise<TestHotel> {
  const schemaName = newSchemaName();
  const hotel = await onboardHotel(superUser, {
    hotelName: name,
    schemaName,
    planCode: "pro",
    owner: { kind: "new", name: "Owner", email: newEmail() },
  });
  if (!hotel.ready) throw new Error(`The test hotel was not set up: ${hotel.problem}`);
  schemas.set(hotel.hotelId, schemaName);
  const ownerBrowser = await firstLogin(hotel.ownerEmail, hotel.temporaryPassword!);
  const added = await addManager(await actorOf(ownerBrowser), { name: "Manager", email: newEmail() });
  const managerBrowser = await firstLogin(added.email, added.temporaryPassword!);
  return {
    id: hotel.hotelId,
    schema: schemaName,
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

/**
 * Raw SQL with `$1`, `$2` placeholders, as a Drizzle query: the values are sent as parameters, never put in the text. For tests that
 * write the statement the app would never write, to see what the database itself refuses.
 */
export function rawSql(text: string, values: unknown[]) {
  const parts = text.split(/\$(\d+)/);
  return sql.join(parts.map((part, i) => (i % 2 ? sql`${values[Number(part) - 1]}` : sql.raw(part))), sql.raw(""));
}
