import { createClient } from "@supabase/supabase-js";
import { eq } from "drizzle-orm";
import { withDb, type Db, type DbScope } from "./db";
import { env } from "./env";
import { accessToken, DriveDisconnectedError, deleteFile, downloadFile, requireGoogleConfig, uploadFile } from "./google-drive";
import { openText } from "./photo-crypto";
import { hotelStorage } from "./schema";

/**
 * Where encrypted ID photos and signatures live. `put` returns the reference to keep with the record, and `get` and `remove` take
 * it back. For the private bucket the reference is the path. For a hotel's Google Drive it is `gdrive:<hotel id>:<file id>`, so a
 * file is always found where it was put, also after the hotel's store is changed.
 */
export interface PhotoStore {
  put(path: string, bytes: Uint8Array): Promise<string>;
  get(ref: string): Promise<Uint8Array>;
  remove(ref: string): Promise<void>;
}

export const PHOTO_BUCKET = "id-photos";
const DRIVE_PREFIX = "gdrive:";

export const driveRef = (hotelId: string, fileId: string) => `${DRIVE_PREFIX}${hotelId}:${fileId}`;
/** The hotel and the Drive file a reference points to, or null for a file in the private bucket. */
export function parseDriveRef(ref: string): { hotelId: string; fileId: string } | null {
  if (!ref.startsWith(DRIVE_PREFIX)) return null;
  const [hotelId, fileId] = ref.slice(DRIVE_PREFIX.length).split(":");
  return hotelId && fileId ? { hotelId, fileId } : null;
}

/** The Supabase Storage bucket, reached with the server's secret key. It is never given to a browser. */
export function supabasePhotoStore(): PhotoStore {
  const bucket = () =>
    createClient(env("NEXT_SUPABASE_URL"), env("SUPABASE_SECRET_KEY"), { auth: { persistSession: false } }).storage.from(PHOTO_BUCKET);
  return {
    async put(path, bytes) {
      const { error } = await bucket().upload(path, bytes, { contentType: "application/octet-stream", upsert: false });
      if (error) throw new Error(`The photo could not be stored: ${error.message}`);
      return path;
    },
    async get(path) {
      const { data, error } = await bucket().download(path);
      if (error || !data) throw new Error("The photo could not be read.");
      return new Uint8Array(await data.arrayBuffer());
    },
    async remove(path) {
      const { error } = await bucket().remove([path]);
      if (error) throw new Error(`The photo could not be erased: ${error.message}`);
    },
  };
}

/** How the store finds a hotel's setting: the row of `hotel_storage`, or nothing. */
export type StoreRow = { provider: string; folderId: string | null; refreshTokenEnc: string | null };
export type StoreLookup = (hotelId: string) => Promise<StoreRow | null | undefined>;

/** The lookup that reads inside a transaction the caller already has. */
export const lookupIn = (db: Db): StoreLookup => async (hotelId) =>
  (await db.select({ provider: hotelStorage.provider, folderId: hotelStorage.folderId, refreshTokenEnc: hotelStorage.refreshTokenEnc }).from(hotelStorage).where(eq(hotelStorage.hotelId, hotelId)).limit(1))[0];

/** A hotel's store settings, or null when it has none (the hotel uses the private bucket). `connected` is false until its owner signs in with Google. */
async function driveOf(lookup: StoreLookup, hotelId: string) {
  const row = await lookup(hotelId);
  if (!row) return null;
  const chosen = row.provider === "google_drive";
  return row.folderId && row.refreshTokenEnc
    ? { chosen, connected: true as const, folderId: row.folderId, refreshToken: openText(row.refreshTokenEnc) }
    : { chosen, connected: false as const };
}

/**
 * Sends each file where its hotel keeps its files. New files of a hotel set to Google Drive go to its Drive. Until the owner has
 * connected it they are refused (the booking screen switches photos off then), never put somewhere else. Files already stored are read and erased where they are, whatever the
 * hotel's setting is now. `db` reads the setting: use the person's own transaction, or the system's for the daily job.
 */
export function routedPhotoStore(lookup: StoreLookup, fallback: PhotoStore = supabasePhotoStore(), drive: typeof fetch = fetch): PhotoStore {
  // One read of a hotel's setting for as long as this store is used, however many files it handles (no query per file).
  const known = new Map<string, ReturnType<typeof driveOf>>();
  const connectionOf = (hotelId: string) => (known.has(hotelId) ? known : known.set(hotelId, driveOf(lookup, hotelId))).get(hotelId)!;
  const driveToken = async (hotelId: string) => {
    const connection = await connectionOf(hotelId);
    if (!connection?.connected) throw new DriveDisconnectedError();
    return { connection, token: await accessToken(requireGoogleConfig(), connection.refreshToken, drive) };
  };
  return {
    async put(path, bytes) {
      const hotelId = path.split("/")[0]!;
      const connection = await connectionOf(hotelId);
      if (!connection?.chosen) return fallback.put(path, bytes);
      if (!connection.connected) throw new DriveDisconnectedError();
      const token = await accessToken(requireGoogleConfig(), connection.refreshToken, drive);
      const fileId = await uploadFile(token, connection.folderId, `${path.split("/").pop()}.enc`, bytes, drive);
      return driveRef(hotelId, fileId);
    },
    async get(ref) {
      const found = parseDriveRef(ref);
      if (!found) return fallback.get(ref);
      return downloadFile((await driveToken(found.hotelId)).token, found.fileId, drive);
    },
    async remove(ref) {
      const found = parseDriveRef(ref);
      if (!found) return fallback.remove(ref);
      await deleteFile((await driveToken(found.hotelId)).token, found.fileId, drive);
    },
  };
}

/** For tests: keeps photos in memory. */
export function memoryPhotoStore(): PhotoStore & { files: Map<string, Uint8Array> } {
  const files = new Map<string, Uint8Array>();
  return {
    files,
    async put(path, bytes) { files.set(path, bytes); return path; },
    async get(path) {
      const found = files.get(path);
      if (!found) throw new Error("The photo could not be read.");
      return found;
    },
    async remove(path) { files.delete(path); },
  };
}

/** For work that holds no transaction of its own (a report): each lookup of a hotel's setting runs in a short one of the person's. */
export const photoStoreFor = (scope: DbScope): PhotoStore =>
  photoStore((hotelId) => withDb(scope, (db) => lookupIn(db)(hotelId), { retry: true }));

let override: PhotoStore | undefined;
/** The store for this request. It is made for each call, because it reads the hotel's setting through the caller's own transaction. */
export const photoStore = (source: Db | StoreLookup): PhotoStore =>
  // PHOTO_STORE=memory is for tests against the local Supabase only: it is ignored for any other address.
  override ?? (process.env.PHOTO_STORE === "memory" && /^https?:\/\/(127\.0\.0\.1|localhost)[:/]/.test(process.env.NEXT_SUPABASE_URL ?? "")
    ? (override = memoryPhotoStore())
    : routedPhotoStore(typeof source === "function" ? source : lookupIn(source)));
export const setPhotoStore = (store: PhotoStore | undefined) => { override = store; };
