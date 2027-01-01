import { createHmac, timingSafeEqual } from "node:crypto";
import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import { recordAudit } from "./audit";
import { assertReady, assertSuperUser, scopeOf, type Actor } from "./auth";
import { withDb } from "./db";
import { AppError, ForbiddenError } from "./errors";
import {
  accessToken, accountEmail, authorizeUrl, createFolder, DriveDisconnectedError, DriveUnavailableError, exchangeCode, folderIsUsable,
  googleConfig, redirectFor, requireGoogleConfig,
} from "./google-drive";
import { openText, photoKey, sealText } from "./photo-crypto";
import { hotels, hotelStorage } from "./schema";

export const STORAGE_PROVIDERS = ["supabase", "google_drive"] as const;
export type StorageProvider = (typeof STORAGE_PROVIDERS)[number];

/** What a person may see of a hotel's store. Never the token. */
export interface StorageView {
  provider: StorageProvider;
  connected: boolean;
  googleEmail: string | null;
  connectedAt: string | null;
  /** False while the app owner has not set up Google for this app (see .env.example): Drive cannot be connected yet. */
  googleReady: boolean;
}

const VIEW = { provider: hotelStorage.provider, folderId: hotelStorage.folderId, googleEmail: hotelStorage.googleEmail, connectedAt: hotelStorage.connectedAt };
const FOLDER_NAME = "Hotel ID photos (encrypted)";

const view = (row: { provider: string; folderId: string | null; googleEmail: string | null; connectedAt: Date | null } | null): StorageView => ({
  provider: row?.provider === "google_drive" ? "google_drive" : "supabase",
  connected: Boolean(row?.folderId),
  googleEmail: row?.googleEmail ?? null,
  connectedAt: row?.connectedAt?.toISOString() ?? null,
  googleReady: googleConfig() !== null,
});

/** The store of the hotel the person is working in. */
export async function getStorage(actor: Actor): Promise<StorageView> {
  assertReady(actor);
  if (!actor.hotel) throw new ForbiddenError();
  const [row] = await withDb(scopeOf(actor), (db) => db.select(VIEW).from(hotelStorage).where(eq(hotelStorage.hotelId, actor.hotel!.id)).limit(1), { retry: true });
  return view(row ?? null);
}

/** What a device needs to know of the store: whether ID photos can be saved now (see `photosOff`). */
export async function photoStorageNow(actor: Actor): Promise<{ provider: StorageProvider; connected: boolean }> {
  const { provider, connected } = await getStorage(actor);
  return { provider, connected };
}

/** The app owner's list: every hotel's store, in one read. */
export async function listStorage(actor: Actor, hotelIds: string[]): Promise<Map<string, StorageView>> {
  assertSuperUser(actor);
  if (!hotelIds.length) return new Map();
  const rows = await withDb({ userId: actor.userId }, (db) => db.select({ hotelId: hotelStorage.hotelId, ...VIEW }).from(hotelStorage).where(inArray(hotelStorage.hotelId, hotelIds)), { retry: true });
  const byHotel = new Map(rows.map((r) => [r.hotelId, r]));
  return new Map(hotelIds.map((id) => {
    const r = byHotel.get(id);
    return [id, view(r ?? null)];
  }));
}

/** The app owner chooses where a hotel's ID photos and signatures go from now on. Files already stored stay where they are. */
export async function setStorageProvider(actor: Actor, hotelId: string, provider: string): Promise<void> {
  assertSuperUser(actor);
  if (!(STORAGE_PROVIDERS as readonly string[]).includes(provider)) throw new AppError("Choose the app's own storage or Google Drive.");
  if (provider === "google_drive" && !googleConfig()) throw new AppError("Google is not set up for this app yet. Add the Google keys to the server settings first.");
  await withDb({ userId: actor.userId, hotelId }, async (db) => {
    const [hotel] = await db.select({ id: hotels.id }).from(hotels).where(and(eq(hotels.id, hotelId), isNull(hotels.deletedAt))).limit(1);
    if (!hotel) throw new AppError("This hotel was not found.");
    const [before] = await db.select({ provider: hotelStorage.provider }).from(hotelStorage).where(eq(hotelStorage.hotelId, hotelId)).limit(1);
    await db.insert(hotelStorage).values({ hotelId, provider }).onConflictDoNothing();
    await db.update(hotelStorage).set({ provider, updatedBy: actor.userId, updatedAt: new Date() }).where(eq(hotelStorage.hotelId, hotelId));
    if ((before?.provider ?? "supabase") !== provider) {
      await recordAudit(db, { actorId: actor.userId, hotelId, action: "storage.provider_set", entityType: "hotel", entityId: hotelId, before: { provider: before?.provider ?? "supabase" }, after: { provider } });
    }
  });
}

// ------------------------------------------------------------------------------ connecting

const STATE_MINUTES = 10;
const sign = (body: string) => createHmac("sha256", photoKey()).update(`drive-connect:${body}`).digest("base64url");

function owner(actor: Actor) {
  assertReady(actor);
  // A super user with the hotel open for support counts as its owner (see auth.ts).
  if (!actor.hotel || actor.hotel.role !== "owner") throw new ForbiddenError("Only the hotel's owner can connect Google Drive.");
  return actor.hotel;
}

/** Where to send the owner to sign in with Google. The `state` ties the answer to this person and this hotel, for ten minutes. */
export function startConnect(actor: Actor, now = new Date(), host: string | null = null): string {
  const hotel = owner(actor);
  const body = Buffer.from(`${actor.userId}.${hotel.id}.${now.getTime() + STATE_MINUTES * 60_000}`).toString("base64url");
  return authorizeUrl(redirectFor(requireGoogleConfig(), host), `${body}.${sign(body)}`);
}

function checkState(actor: Actor, hotelId: string, state: string, now: Date) {
  const [body, signature] = state.split(".");
  const expected = body ? sign(body) : "";
  const genuine = Boolean(body && signature) && signature!.length === expected.length && timingSafeEqual(Buffer.from(signature!), Buffer.from(expected));
  const [userId, forHotel, until] = genuine ? Buffer.from(body!, "base64url").toString().split(".") : [];
  if (!genuine || userId !== actor.userId || forHotel !== hotelId) throw new ForbiddenError("This sign-in was not started here. Start again from Hotel details.");
  if (Number(until) < now.getTime()) throw new AppError("This sign-in took too long. Start again from Hotel details.");
}

/** Finishes the sign-in: keeps the token (encrypted) and makes the hotel's folder, or finds it again when the same account returns. */
export async function finishConnect(actor: Actor, code: string, state: string, send: typeof fetch = fetch, now = new Date(), host: string | null = null): Promise<void> {
  const hotel = owner(actor);
  checkState(actor, hotel.id, state, now);
  const config = redirectFor(requireGoogleConfig(), host); // the same address as at the start: Google checks they match
  const [chosen] = await withDb(scopeOf(actor), (db) => db.select({ provider: hotelStorage.provider, folderId: hotelStorage.folderId, googleEmail: hotelStorage.googleEmail }).from(hotelStorage).where(eq(hotelStorage.hotelId, hotel.id)).limit(1), { retry: true });
  if (chosen?.provider !== "google_drive") throw new AppError("The app owner has not switched this hotel to Google Drive.");

  // The sign-in is outside the transaction: a call to Google must not hold a database connection.
  const tokens = await exchangeCode(config, code, send);
  const email = await accountEmail(tokens.accessToken, send);
  const sameAccount = chosen.folderId !== null && chosen.googleEmail === email;
  if (chosen.folderId && !sameAccount) {
    // Files already in the old Drive could no longer be opened from the new one.
    const { rows: kept } = await withDb(scopeOf(actor), (db) => db.execute<{ n: string }>(sql`
      select (select count(*) from id_photos where hotel_id = ${hotel.id}::uuid and deleted_at is null and storage_path like 'gdrive:%')
           + (select count(*) from booking_signatures where hotel_id = ${hotel.id}::uuid and deleted_at is null and storage_path like 'gdrive:%') as n`), { retry: true });
    if (Number(kept[0]?.n ?? 0) > 0) throw new AppError(`This hotel still has photos or signatures in ${chosen.googleEmail}. Connect that same Google account again, or wait until the retention period has erased them.`);
  }
  const folderId = sameAccount && (await folderIsUsable(tokens.accessToken, chosen.folderId!, send)) ? chosen.folderId! : await createFolder(tokens.accessToken, FOLDER_NAME, send);

  await withDb(scopeOf(actor), async (db) => {
    const done = await db.update(hotelStorage)
      .set({ folderId, googleEmail: email, refreshTokenEnc: sealText(tokens.refreshToken), connectedAt: now, connectedBy: actor.userId, updatedBy: actor.userId, updatedAt: now })
      .where(eq(hotelStorage.hotelId, hotel.id));
    if (done.rowCount !== 1) throw new AppError("Google Drive could not be connected.");
    await recordAudit(db, { actorId: actor.userId, hotelId: hotel.id, action: "storage.connected", entityType: "hotel", entityId: hotel.id, after: { provider: "google_drive", account: email } });
  });
}

/** Forgets the connection. Files already in the Drive stay there; connecting the same Google account again opens them again. */
export async function disconnect(actor: Actor): Promise<void> {
  const hotel = owner(actor);
  await withDb(scopeOf(actor), async (db) => {
    const [before] = await db.select({ googleEmail: hotelStorage.googleEmail, folderId: hotelStorage.folderId }).from(hotelStorage).where(eq(hotelStorage.hotelId, hotel.id)).limit(1);
    if (!before?.folderId) return;
    await db.update(hotelStorage)
      .set({ folderId: null, googleEmail: null, refreshTokenEnc: null, connectedAt: null, connectedBy: null, updatedBy: actor.userId, updatedAt: new Date() })
      .where(eq(hotelStorage.hotelId, hotel.id));
    await recordAudit(db, { actorId: actor.userId, hotelId: hotel.id, action: "storage.disconnected", entityType: "hotel", entityId: hotel.id, before: { account: before.googleEmail } });
  });
}

export type ConnectionHealth = "ok" | "reconnect" | "unreachable";

/** Asks Google whether the hotel's connection still works: the token, and the folder. For the owner's page, not for every save. */
export async function checkConnection(actor: Actor, send: typeof fetch = fetch): Promise<ConnectionHealth> {
  const hotel = owner(actor);
  const [row] = await withDb(scopeOf(actor), (db) => db.select({ folderId: hotelStorage.folderId, refreshTokenEnc: hotelStorage.refreshTokenEnc }).from(hotelStorage).where(eq(hotelStorage.hotelId, hotel.id)).limit(1), { retry: true });
  if (!row?.folderId || !row.refreshTokenEnc) return "reconnect";
  try {
    const token = await accessToken(requireGoogleConfig(), openText(row.refreshTokenEnc), send);
    return (await folderIsUsable(token, row.folderId, send)) ? "ok" : "reconnect";
  } catch (error) {
    if (error instanceof DriveDisconnectedError) return "reconnect";
    if (error instanceof DriveUnavailableError) return "unreachable";
    throw error;
  }
}
