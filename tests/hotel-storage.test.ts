import { randomUUID } from "node:crypto";
import sharp from "sharp";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { Actor } from "@/server/auth";
import { countQueries, withDb } from "@/server/db";
import { ForbiddenError } from "@/server/errors";
import { DriveDisconnectedError, forgetAccessTokens } from "@/server/google-drive";
import { saveGuest } from "@/server/guests";
import { checkConnection, disconnect, finishConnect, getStorage, listStorage, setStorageProvider, startConnect } from "@/server/hotel-storage";
import { openPhoto, storeIdPhoto, viewLink } from "@/server/id-photos";
import { openText } from "@/server/photo-crypto";
import { photosOff } from "@/shared/id-photos";
import { lookupIn, memoryPhotoStore, routedPhotoStore, setPhotoStore } from "@/server/photo-store";
import { admin, createHotel, createSuperUser, type TestHotel, inHotel } from "./helpers";
import { FakeGoogle } from "./fake-google";

process.env.GOOGLE_CLIENT_ID = "client-id";
process.env.GOOGLE_CLIENT_SECRET = "client-secret";
process.env.GOOGLE_REDIRECT_URI = "https://hms.example/api/google-drive/callback";

let superUser: Actor;
let hotel: TestHotel;
let other: TestHotel;
let owner: Actor;
let manager: Actor;
let google: FakeGoogle;
let fallback: ReturnType<typeof memoryPhotoStore>;

beforeAll(async () => {
  superUser = await createSuperUser();
  hotel = await createHotel(superUser, "Drive Hotel");
  other = await createHotel(superUser, "Drive Hotel Two");
  owner = await hotel.owner();
  manager = await hotel.manager();
});
beforeEach(() => {
  google = new FakeGoogle();
  fallback = memoryPhotoStore();
  forgetAccessTokens();
  // The photo store of a request, with this test's Google and the private bucket in memory. A real request makes a new one each time, so
  // that what it knows of a hotel's setting is never older than the request: this one does the same.
  const request = () => routedPhotoStore(
  // One read of the hotel's setting, as the request would make.
  (hotelId) => withDb({ userId: owner.userId, hotelId: hotel.id }, (db) => lookupIn(db)(hotelId)), fallback, google.fetch);
  setPhotoStore({ put: (path, bytes) => request().put(path, bytes), get: (ref) => request().get(ref), remove: (ref) => request().remove(ref) });
});

const stateOf = (url: string) => new URL(url).searchParams.get("state")!;
const connect = async (actor = owner, code = "good-code") => finishConnect(actor, code, stateOf(startConnect(actor)), google.fetch);
const picture = () => sharp({ create: { width: 8, height: 8, channels: 3, background: "#369" } }).png().toBuffer();
async function addPhoto(): Promise<{ id: string; path: string }> {
  const guestId = randomUUID();
  const id = randomUUID();
  await withDb({ userId: owner.userId, hotelId: hotel.id }, async (db) => {
    await saveGuest(db, owner, { id: guestId, name: "Drive Guest", phone: "1" });
    await storeIdPhoto(db, owner, { id, guestId, bytes: await picture() });
  });
  const row = (await inHotel(hotel).query("select storage_path from id_photos where id = $1", [id])).rows[0] as { storage_path: string };
  return { id, path: row.storage_path };
}

describe("choosing where a hotel keeps its photos", () => {
  it("tells devices to switch photos off only for a Drive hotel that is not connected", async () => {
    expect(photosOff({ provider: "google_drive", connected: false })).toBe(true);
    expect(photosOff({ provider: "google_drive", connected: true })).toBe(false);
    expect(photosOff({ provider: "supabase", connected: false })).toBe(false);
    expect(photosOff(undefined)).toBe(false);
  });

  it("starts on the app's own storage, with nothing connected", async () => {
    expect(await getStorage(owner)).toMatchObject({ provider: "supabase", connected: false, googleEmail: null, googleReady: true });
  });

  it("is the app owner's choice only", async () => {
    await expect(setStorageProvider(owner, hotel.id, "google_drive")).rejects.toBeInstanceOf(ForbiddenError);
    await expect(setStorageProvider(manager, hotel.id, "google_drive")).rejects.toBeInstanceOf(ForbiddenError);
    expect((await getStorage(owner)).provider).toBe("supabase");
  });

  it("refuses an unknown store, and Drive while Google is not set up on the server", async () => {
    await expect(setStorageProvider(superUser, hotel.id, "dropbox")).rejects.toThrow("Choose");
    const id = process.env.GOOGLE_CLIENT_ID;
    delete process.env.GOOGLE_CLIENT_ID;
    try {
      await expect(setStorageProvider(superUser, hotel.id, "google_drive")).rejects.toThrow("not set up");
      expect((await getStorage(owner)).googleReady).toBe(false);
    } finally {
      process.env.GOOGLE_CLIENT_ID = id;
    }
  });

  it("costs the same number of queries for one hotel as for many", async () => {
    const one = await countQueries(() => listStorage(superUser, [hotel.id]));
    const many = await countQueries(() => listStorage(superUser, [hotel.id, other.id, randomUUID(), randomUUID(), randomUUID()]));
    expect(many.queries).toBe(one.queries);
    expect(many.result.size).toBe(5);
  });

  it("lists every hotel's store in one read, and writes the choice to the audit log", async () => {
    await setStorageProvider(superUser, hotel.id, "google_drive");
    const list = await listStorage(superUser, [hotel.id, other.id]);
    expect(list.get(hotel.id)?.provider).toBe("google_drive");
    expect(list.get(other.id)?.provider).toBe("supabase");
    const { rows } = await admin.query("select after from hms.audit_log where hotel_id = $1 and action = 'storage.provider_set'", [hotel.id]);
    expect(rows.map((r) => r.after)).toContainEqual({ provider: "google_drive" });
  });
});

describe("connecting the owner's Drive", () => {
  it("cannot start before the app owner chose Drive, and only the owner can start", async () => {
    await setStorageProvider(superUser, other.id, "supabase");
    const otherOwner = await other.owner();
    await expect(finishConnect(otherOwner, "good-code", stateOf(startConnect(otherOwner)), google.fetch)).rejects.toThrow("has not switched");
    await setStorageProvider(superUser, hotel.id, "google_drive");
    expect(() => startConnect(manager)).toThrow(ForbiddenError);
    expect(() => startConnect(superUser)).toThrow(ForbiddenError); // not in a hotel
  });

  it("keeps the token encrypted, makes a folder, and shows the account but never the token", async () => {
    await setStorageProvider(superUser, hotel.id, "google_drive");
    await connect();
    const view = await getStorage(owner);
    expect(view).toMatchObject({ provider: "google_drive", connected: true, googleEmail: "owner@example.com" });
    expect(JSON.stringify(view)).not.toContain("refresh");
    const row = (await admin.query("select folder_id, refresh_token_enc from hms.hotel_storage where hotel_id = $1", [hotel.id])).rows[0] as { folder_id: string; refresh_token_enc: string };
    expect(row.refresh_token_enc).not.toContain("r1-long-refresh-token-value");
    expect(openText(row.refresh_token_enc)).toBe("r1-long-refresh-token-value");
    expect(google.folders.has(row.folder_id)).toBe(true);
    expect(await checkConnection(owner, google.fetch)).toBe("ok");
    const { rows } = await admin.query("select after from hms.audit_log where hotel_id = $1 and action = 'storage.connected'", [hotel.id]);
    expect(JSON.stringify(rows)).not.toContain("r1-long");
    expect(rows.length).toBeGreaterThan(0);
  });

  it("refuses a sign-in that was not started by this person in this hotel, or took too long, or was changed", async () => {
    await setStorageProvider(superUser, hotel.id, "google_drive");
    const mine = stateOf(startConnect(owner));
    const otherOwner = await other.owner();
    await expect(finishConnect(otherOwner, "good-code", mine, google.fetch)).rejects.toBeInstanceOf(ForbiddenError);
    await expect(finishConnect(owner, "good-code", `${mine}x`, google.fetch)).rejects.toBeInstanceOf(ForbiddenError);
    await expect(finishConnect(owner, "good-code", "nonsense", google.fetch)).rejects.toBeInstanceOf(ForbiddenError);
    const old = stateOf(startConnect(owner, new Date(Date.now() - 11 * 60_000)));
    await expect(finishConnect(owner, "good-code", old, google.fetch)).rejects.toThrow("took too long");
  });

  it("says so when Google's permission is taken back, and connects again with the same account", async () => {
    await setStorageProvider(superUser, hotel.id, "google_drive");
    await connect();
    google.refresh = "revoked";
    forgetAccessTokens();
    expect(await checkConnection(owner, google.fetch)).toBe("reconnect");
    google.refresh = "ok";
    forgetAccessTokens();
    const before = (await admin.query("select folder_id from hms.hotel_storage where hotel_id = $1", [hotel.id])).rows[0].folder_id;
    await connect();
    expect((await admin.query("select folder_id from hms.hotel_storage where hotel_id = $1", [hotel.id])).rows[0].folder_id).toBe(before); // the same folder
  });
});

describe("photos of a hotel on Drive", () => {
  it("go to the owner's Drive encrypted, open from there, and a disconnect keeps them there", async () => {
    await setStorageProvider(superUser, hotel.id, "google_drive");
    await connect();
    const photo = await addPhoto();
    expect(photo.path.startsWith(`gdrive:${hotel.id}:`)).toBe(true);
    expect(fallback.files.size).toBe(0);
    const stored = [...google.files.values()];
    expect(stored).toHaveLength(1);
    const head = Buffer.from(stored[0]!.bytes).toString("latin1");
    expect(head).not.toContain("WEBP");
    expect(head).not.toContain("PNG"); // it is ciphertext, not a picture

    const { url } = await viewLink(owner, photo.id);
    const opened = await openPhoto(owner, url.split("/").pop()!);
    expect(opened.mime).toBe("image/webp");
    expect(Buffer.from(opened.bytes).subarray(8, 12).toString()).toBe("WEBP");

    await disconnect(owner);
    expect(await getStorage(owner)).toMatchObject({ provider: "google_drive", connected: false, googleEmail: null });
    expect(google.files.size).toBe(1); // still in the owner's Drive
    const row = (await admin.query("select refresh_token_enc from hms.hotel_storage where hotel_id = $1", [hotel.id])).rows[0];
    expect(row.refresh_token_enc).toBeNull();
    // Until connected again, new photos are refused (the booking screen switches them off): never put in another store.
    await expect(addPhoto()).rejects.toBeInstanceOf(DriveDisconnectedError);
    expect(fallback.files.size).toBe(0);
  });

  it("do not move when the hotel is switched back: old ones are read from the Drive, new ones go to the private bucket", async () => {
    await setStorageProvider(superUser, hotel.id, "google_drive");
    await connect();
    const first = await addPhoto();
    await setStorageProvider(superUser, hotel.id, "supabase");
    const second = await addPhoto();
    expect(first.path.startsWith("gdrive:")).toBe(true);
    expect(second.path.startsWith("gdrive:")).toBe(false);
    const { url } = await viewLink(owner, first.id);
    expect((await openPhoto(owner, url.split("/").pop()!)).mime).toBe("image/webp");
  });

  it("keep the owner from linking another account while photos are still in the first one", async () => {
    await setStorageProvider(superUser, hotel.id, "google_drive");
    await connect();
    await addPhoto();
    google.email = "someone-else@example.com";
    await expect(connect()).rejects.toThrow("owner@example.com");
  });

  it("are kept for a retry, not refused, when Google does not answer", async () => {
    await setStorageProvider(superUser, hotel.id, "google_drive");
    await connect();
    google.refresh = "down";
    forgetAccessTokens();
    const guestId = randomUUID();
    await expect(withDb({ userId: owner.userId, hotelId: hotel.id }, async (db) => {
      await saveGuest(db, owner, { id: guestId, name: "Retry Guest", phone: "1" });
      await storeIdPhoto(db, owner, { id: randomUUID(), guestId, bytes: await picture() });
    })).rejects.toMatchObject({ message: expect.stringContaining("tried again") });
    expect((await inHotel(hotel).query("select count(*)::int as n from id_photos where guest_id = $1", [guestId])).rows[0].n).toBe(0); // no record without its file
  });
});
