import { createClient } from "@supabase/supabase-js";
import { env } from "./env";

/** Where encrypted ID photos live. A private bucket with no public address. */
export interface PhotoStore {
  put(path: string, bytes: Uint8Array): Promise<void>;
  get(path: string): Promise<Uint8Array>;
  remove(path: string): Promise<void>;
}

export const PHOTO_BUCKET = "id-photos";

/** The Supabase Storage bucket, reached with the server's secret key. It is never given to a browser. */
export function supabasePhotoStore(): PhotoStore {
  const bucket = () =>
    createClient(env("NEXT_PUBLIC_SUPABASE_URL"), env("SUPABASE_SECRET_KEY"), { auth: { persistSession: false } }).storage.from(PHOTO_BUCKET);
  return {
    async put(path, bytes) {
      const { error } = await bucket().upload(path, bytes, { contentType: "application/octet-stream", upsert: false });
      if (error) throw new Error(`The photo could not be stored: ${error.message}`);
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

/** For tests: keeps photos in memory. */
export function memoryPhotoStore(): PhotoStore & { files: Map<string, Uint8Array> } {
  const files = new Map<string, Uint8Array>();
  return {
    files,
    async put(path, bytes) { files.set(path, bytes); },
    async get(path) {
      const found = files.get(path);
      if (!found) throw new Error("The photo could not be read.");
      return found;
    },
    async remove(path) { files.delete(path); },
  };
}

let current: PhotoStore | undefined;
export const photoStore = (): PhotoStore =>
  // PHOTO_STORE=memory is for tests against the local Supabase only: it is ignored for any other address.
  (current ??= process.env.PHOTO_STORE === "memory" && /^https?:\/\/(127\.0\.0\.1|localhost)[:/]/.test(process.env.NEXT_PUBLIC_SUPABASE_URL ?? "")
    ? memoryPhotoStore()
    : supabasePhotoStore());
export const setPhotoStore = (store: PhotoStore | undefined) => { current = store; };
