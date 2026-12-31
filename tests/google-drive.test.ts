import { beforeEach, describe, expect, it } from "vitest";
import {
  accessToken, authorizeUrl, deleteFile, downloadFile, DriveDisconnectedError, DriveUnavailableError, exchangeCode, folderIsUsable, forgetAccessTokens,
  redirectFor, uploadFile, type GoogleConfig,
} from "@/server/google-drive";
import { openText, sealText } from "@/server/photo-crypto";
import { FakeGoogle } from "./fake-google";
import { driveRef, memoryPhotoStore, parseDriveRef, routedPhotoStore } from "@/server/photo-store";

process.env.PHOTO_ENCRYPTION_KEY ||= Buffer.alloc(32, 7).toString("base64");
process.env.GOOGLE_CLIENT_ID = "client-id";
process.env.GOOGLE_CLIENT_SECRET = "client-secret";
process.env.GOOGLE_REDIRECT_URI = "https://hms.example/api/google-drive/callback";

const config: GoogleConfig = { clientId: "client-id", clientSecret: "client-secret", redirectUri: "https://hms.example/api/google-drive/callback" };
const HOTEL = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";

let google: FakeGoogle;
beforeEach(() => {
  google = new FakeGoogle();
  forgetAccessTokens();
});

describe("the redirect address", () => {
  const both = { ...config, redirectUri: "http://localhost:3000/api/google-drive/callback,https://hms.example/api/google-drive/callback" };
  it("takes the address that matches where the person came from, when the setting lists several", () => {
    expect(redirectFor(both, "localhost:3000").redirectUri).toBe("http://localhost:3000/api/google-drive/callback");
    expect(redirectFor(both, "hms.example").redirectUri).toBe("https://hms.example/api/google-drive/callback");
    expect(redirectFor({ ...both, redirectUri: both.redirectUri.replace(",", " , ") }, "hms.example").redirectUri).toBe("https://hms.example/api/google-drive/callback");
  });
  it("falls back to the first address for an unknown host, and leaves a single address as it is", () => {
    expect(redirectFor(both, "other.example").redirectUri).toBe("http://localhost:3000/api/google-drive/callback");
    expect(redirectFor(both, null).redirectUri).toBe("http://localhost:3000/api/google-drive/callback");
    expect(redirectFor(config, "anything").redirectUri).toBe(config.redirectUri);
  });
  it("sends Google one address, never the whole list", () => {
    expect(new URL(authorizeUrl(redirectFor(both, "hms.example"), "s")).searchParams.get("redirect_uri")).toBe("https://hms.example/api/google-drive/callback");
  });
});

describe("signing in with Google", () => {
  it("asks only for files the app makes itself, offline, for this person's state", () => {
    const url = new URL(authorizeUrl(config, "the-state"));
    expect(url.searchParams.get("scope")).toContain("auth/drive.file");
    expect(url.searchParams.get("scope")).not.toMatch(/auth\/drive(\s|$)/); // never the whole Drive
    expect(url.searchParams.get("access_type")).toBe("offline");
    expect(url.searchParams.get("state")).toBe("the-state");
    expect(url.searchParams.get("redirect_uri")).toBe(config.redirectUri);
  });

  it("trades the code for a refresh token, and says so when Google gives none", async () => {
    expect((await exchangeCode(config, "good-code", google.fetch)).refreshToken).toBe("r1-long-refresh-token-value");
    await expect(exchangeCode(config, "no-refresh", google.fetch)).rejects.toBeInstanceOf(DriveDisconnectedError);
    await expect(exchangeCode(config, "bad", google.fetch)).rejects.toBeInstanceOf(DriveDisconnectedError);
  });

  it("keeps the access token for most of its hour, and asks again after", async () => {
    await accessToken(config, "r-token-aaaaaaaaaaaaaaaaaaaaaaaa", google.fetch, 0);
    await accessToken(config, "r-token-aaaaaaaaaaaaaaaaaaaaaaaa", google.fetch, 60_000);
    expect(google.refreshCalls).toBe(1);
    await accessToken(config, "r-token-aaaaaaaaaaaaaaaaaaaaaaaa", google.fetch, 3_600_000);
    expect(google.refreshCalls).toBe(2);
  });

  it("tells a taken-back permission (the owner must act) from Google being down (try again)", async () => {
    google.refresh = "revoked";
    await expect(accessToken(config, "r-token-bbbbbbbbbbbbbbbbbbbbbbbb", google.fetch)).rejects.toBeInstanceOf(DriveDisconnectedError);
    google.refresh = "down";
    await expect(accessToken(config, "r-token-cccccccccccccccccccccccc", google.fetch)).rejects.toBeInstanceOf(DriveUnavailableError);
  });
});

describe("files in the Drive", () => {
  it("stores, reads and permanently erases a file", async () => {
    const id = await uploadFile("a1", "folder-1", "abc.enc", new Uint8Array([1, 2, 3, 250, 0, 13, 10]), google.fetch);
    expect([...(await downloadFile("a1", id, google.fetch))]).toEqual([1, 2, 3, 250, 0, 13, 10]);
    await deleteFile("a1", id, google.fetch);
    expect(google.files.size).toBe(0);
    await deleteFile("a1", id, google.fetch); // already gone: counts as erased
    await expect(downloadFile("a1", id, google.fetch)).rejects.toThrow("could not be read");
  });

  it("treats a missing folder as a lost connection, and a binned or deleted one as unusable", async () => {
    await expect(uploadFile("a1", "folder-gone", "x.enc", new Uint8Array([1]), google.fetch)).rejects.toBeInstanceOf(DriveDisconnectedError);
    expect(await folderIsUsable("a1", "folder-1", google.fetch)).toBe(true);
    expect(await folderIsUsable("a1", "folder-gone", google.fetch)).toBe(false);
  });

  it("separates a lost permission (401) from a busy Google (403 rate limit, 500)", async () => {
    google.failNext = { status: 401 };
    await expect(downloadFile("a1", "f", google.fetch)).rejects.toBeInstanceOf(DriveDisconnectedError);
    google.failNext = { status: 403, reason: "rateLimitExceeded" };
    await expect(downloadFile("a1", "f", google.fetch)).rejects.toBeInstanceOf(DriveUnavailableError);
    google.failNext = { status: 403, reason: "insufficientPermissions" };
    await expect(downloadFile("a1", "f", google.fetch)).rejects.toBeInstanceOf(DriveDisconnectedError);
  });
});

describe("a secret kept in the database", () => {
  it("is encrypted, and only this server reads it back", () => {
    const sealed = sealText("r1-long-refresh-token-value");
    expect(sealed).not.toContain("refresh");
    expect(openText(sealed)).toBe("r1-long-refresh-token-value");
  });
});

/** The hotel's row of settings, as the store reads it. Counts the reads. */
function settings(rows: Record<string, { provider: string; folderId: string | null; refreshTokenEnc: string | null }>) {
  const reads: string[] = [];
  const db = { hotelStorage: { findUnique: async ({ where }: { where: { hotelId: string } }) => { reads.push(where.hotelId); return rows[where.hotelId] ?? null; } } };
  return { db: db as never, reads, rows };
}
const connected = (provider = "google_drive") => ({ provider, folderId: "folder-1", refreshTokenEnc: sealText("r1-long-refresh-token-value") });

describe("sending each file to the store its hotel uses", () => {
  it("puts a connected Drive hotel's files in its Drive, and gives back a reference that names the hotel", async () => {
    const fallback = memoryPhotoStore();
    const { db } = settings({ [HOTEL]: connected() });
    const store = routedPhotoStore(db, fallback, google.fetch);
    const ref = await store.put(`${HOTEL}/abcdef`, new Uint8Array([9, 9]));
    expect(parseDriveRef(ref)).toEqual({ hotelId: HOTEL, fileId: "file-1" });
    expect(fallback.files.size).toBe(0);
    expect([...(await store.get(ref))]).toEqual([9, 9]);
    await store.remove(ref);
    expect(google.files.size).toBe(0);
  });

  it("refuses a Drive hotel's new files until it is connected, and never puts them anywhere else", async () => {
    const fallback = memoryPhotoStore();
    const { db } = settings({ [HOTEL]: { provider: "google_drive", folderId: null, refreshTokenEnc: null } }); // chosen, not connected yet
    await expect(routedPhotoStore(db, fallback, google.fetch).put(`${HOTEL}/one`, new Uint8Array([1]))).rejects.toBeInstanceOf(DriveDisconnectedError);
    expect(fallback.files.size).toBe(0);
    expect(google.files.size).toBe(0);
  });

  it("keeps a hotel that is not set to Drive on the private bucket, also after it was connected once", async () => {
    const fallback = memoryPhotoStore();
    const { db } = settings({ [OTHER]: connected("supabase"), [HOTEL]: undefined as never });
    const store = routedPhotoStore(db, fallback, google.fetch);
    expect(await store.put(`${OTHER}/two`, new Uint8Array([2]))).toBe(`${OTHER}/two`);
    expect(await store.put(`${HOTEL}/three`, new Uint8Array([3]))).toBe(`${HOTEL}/three`); // no settings at all
    expect(fallback.files.size).toBe(2);
    expect(google.files.size).toBe(0);
  });

  it("still reads and erases a file where it was put after the hotel is switched back", async () => {
    const { db, rows } = settings({ [HOTEL]: connected() });
    const ref = await routedPhotoStore(db, memoryPhotoStore(), google.fetch).put(`${HOTEL}/abc`, new Uint8Array([5]));
    rows[HOTEL] = connected("supabase");
    const later = routedPhotoStore(db, memoryPhotoStore(), google.fetch);
    expect([...(await later.get(ref))]).toEqual([5]);
    await later.remove(ref);
    expect(google.files.size).toBe(0);
  });

  it("does not read a file from the private bucket when the reference is a Drive one, and the other way round", async () => {
    const fallback = memoryPhotoStore();
    await fallback.put(`${HOTEL}/plain`, new Uint8Array([4]));
    const { db } = settings({ [HOTEL]: connected() });
    const store = routedPhotoStore(db, fallback, google.fetch);
    expect([...(await store.get(`${HOTEL}/plain`))]).toEqual([4]);
    await expect(store.get(driveRef(HOTEL, "missing"))).rejects.toThrow("could not be read");
  });

  it("asks to connect again when a Drive file is wanted but the connection is gone", async () => {
    const { db } = settings({ [HOTEL]: { provider: "google_drive", folderId: null, refreshTokenEnc: null } });
    await expect(routedPhotoStore(db, memoryPhotoStore(), google.fetch).get(driveRef(HOTEL, "f"))).rejects.toBeInstanceOf(DriveDisconnectedError);
    const { db: revoked } = settings({ [HOTEL]: connected() });
    google.refresh = "revoked";
    await expect(routedPhotoStore(revoked, memoryPhotoStore(), google.fetch).put(`${HOTEL}/x`, new Uint8Array([1]))).rejects.toBeInstanceOf(DriveDisconnectedError);
  });

  it("reads a hotel's setting once, however many files it handles", async () => {
    const { db, reads } = settings({ [HOTEL]: connected() });
    const store = routedPhotoStore(db, memoryPhotoStore(), google.fetch);
    const refs: string[] = [];
    for (let i = 0; i < 6; i++) refs.push(await store.put(`${HOTEL}/f${i}`, new Uint8Array([i])));
    await Promise.all(refs.map((ref) => store.get(ref)));
    expect(reads).toEqual([HOTEL]);
  });
});
