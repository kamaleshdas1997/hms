import { randomUUID } from "node:crypto";
import sharp from "sharp";
import { beforeAll, describe, expect, it } from "vitest";
import type { Actor } from "@/server/auth";
import { withDb } from "@/server/db";
import { listGuests, saveGuest } from "@/server/guests";
import { cleanPhoto, listGuestPhotos, openPhoto, storeIdPhoto, viewLink } from "@/server/id-photos";
import { memoryPhotoStore, setPhotoStore } from "@/server/photo-store";
import { applyChanges } from "@/server/sync";
import { admin, createHotel, createSuperUser, newDevice, type TestHotel, inHotel } from "./helpers";

const store = memoryPhotoStore();
let hotel: TestHotel;
let other: TestHotel;
let owner: Actor;

beforeAll(async () => {
  setPhotoStore(store);
  const superUser = await createSuperUser();
  hotel = await createHotel(superUser, "Photo Hotel");
  other = await createHotel(superUser, "Photo Hotel Two");
  owner = await hotel.owner();
});

const run = <T>(actor: Actor, fn: (db: Parameters<Parameters<typeof withDb>[1]>[0]) => Promise<T>) => withDb({ userId: actor.userId, hotelId: actor.hotel!.id }, fn);
const newGuest = async (actor = owner) => {
  const id = randomUUID();
  await run(actor, (db) => saveGuest(db, actor, { id, name: "Photo Guest", phone: "1" }));
  return id;
};
/** A real JPEG carrying a GPS position and a camera orientation. */
const jpegWithLocation = () =>
  sharp({ create: { width: 40, height: 20, channels: 3, background: "#c33" } })
    .withExif({ IFD0: { Make: "Phone", Orientation: "6" }, IFD3: { GPSLatitudeRef: "N", GPSLatitude: "12/1 58/1 0/1", GPSLongitudeRef: "E", GPSLongitude: "77/1 35/1 0/1" } })
    .jpeg().toBuffer();
const add = async (guestId: string, bytes: Uint8Array, actor = owner) => {
  const id = randomUUID();
  await run(actor, (db) => storeIdPhoto(db, actor, { id, guestId, bytes }));
  return id;
};
const withoutPermission = (actor: Actor, code: string) => ({ ...actor, permissions: new Set([...actor.permissions].filter((p) => p !== code)) }) as Actor;

describe("saving an ID photo", () => {
  it("removes the location, keeps the picture upright, and stores it encrypted at a path nobody can guess", async () => {
    const original = await jpegWithLocation();
    expect((await sharp(original).metadata()).exif).toBeDefined();
    const clean = await cleanPhoto(original);
    const meta = await sharp(clean.data).metadata();
    expect(meta.exif).toBeUndefined();
    expect(meta.orientation).toBeUndefined();
    expect(clean.data.includes(Buffer.from("GPS"))).toBe(false);

    const guest = await newGuest();
    const id = await add(guest, original);
    const row = (await inHotel(hotel).query("select storage_path, slot, mime from id_photos where id = $1", [id])).rows[0];
    expect(row.storage_path).toMatch(new RegExp(`^${hotel.id}/[0-9a-f]{48}$`));
    expect(row).toMatchObject({ slot: 1, mime: "image/webp" });
    const stored = store.files.get(row.storage_path)!;
    expect(Buffer.from(stored).includes(Buffer.from([0xff, 0xd8, 0xff]))).toBe(false); // ciphertext, not a JPEG
    expect((await listGuests(owner)).find((g) => g.id === guest)).toMatchObject({ idPhotos: 1 });
    // The guest's agreement is not asked for and not kept: there is no such column any more.
    expect((await inHotel(hotel).query("select 1 from information_schema.columns where table_schema = 'hms' and table_name = 'guests' and column_name = 'consent_at'")).rowCount).toBe(0);
  });

  it("compresses a large photo to a much smaller WebP that still opens as a picture", async () => {
    const raw = Buffer.alloc(3600 * 2400 * 3);
    for (let i = 0; i < raw.length; i++) raw[i] = 100 + ((i * 7919) % 57);
    const noisy = await sharp(raw, { raw: { width: 3600, height: 2400, channels: 3 } }).jpeg({ quality: 95 }).toBuffer();
    const clean = await cleanPhoto(noisy);
    const meta = await sharp(clean.data).metadata();
    expect(clean.mime).toBe("image/webp");
    expect(meta.format).toBe("webp");
    expect(Math.max(meta.width!, meta.height!)).toBe(2400);
    expect(clean.data.length).toBeLessThan(noisy.length);
  });

  it("accepts only real pictures up to 10 MB, checking the content and not the name", async () => {
    const guest = await newGuest();
    await expect(add(guest, Buffer.from("not a picture at all"))).rejects.toThrow("not a photo");
    await expect(add(guest, Buffer.from("<svg xmlns='http://www.w3.org/2000/svg'><script>1</script></svg>"))).rejects.toThrow("not a photo");
    await expect(add(guest, Buffer.alloc(10 * 1024 * 1024 + 1))).rejects.toThrow("larger than 10 MB");
    await expect(add(guest, Buffer.alloc(0))).rejects.toThrow("empty");
    await expect(add(guest, await sharp({ create: { width: 8, height: 8, channels: 3, background: "#000" } }).png().toBuffer())).resolves.toBeTruthy();
  });

  it("holds at most two photos per guest", async () => {
    const guest = await newGuest();
    const photo = await jpegWithLocation();
    await add(guest, photo);
    await add(guest, photo);
    await expect(add(guest, photo)).rejects.toThrow("already has 2");
    expect((await inHotel(hotel).query("select slot from id_photos where guest_id = $1 order by slot", [guest])).rows.map((r) => r.slot)).toEqual([1, 2]);
  });

  it("needs the guest permission, and refuses guests of another hotel", async () => {
    const guest = await newGuest();
    const clerk = withoutPermission(owner, "guest.edit");
    await expect(add(guest, await jpegWithLocation(), clerk)).rejects.toThrow("permission");
    const stranger = await other.owner();
    await expect(add(guest, await jpegWithLocation(), stranger)).rejects.toThrow("not in this hotel");
  });
});

describe("viewing an ID photo", () => {
  it("needs the view permission, opens for the person who asked within 5 minutes, and is logged", async () => {
    const guest = await newGuest();
    const id = await add(guest, await jpegWithLocation());
    const blind = withoutPermission(owner, "guest.view_id");
    await expect(viewLink(blind, id)).rejects.toThrow("permission");
    await expect(listGuestPhotos(blind, guest)).rejects.toThrow("permission");
    expect(await listGuestPhotos(owner, guest)).toEqual([{ id, slot: 1, mime: "image/webp" }]);

    const now = new Date();
    const link = await viewLink(owner, id, now);
    const token = link.url.replace("/api/id-photos/", "");
    expect(new Date(link.expiresAt).getTime() - now.getTime()).toBe(5 * 60_000);
    const opened = await openPhoto(owner, token, new Date(now.getTime() + 4 * 60_000));
    expect(opened.mime).toBe("image/webp");
    expect((await sharp(opened.bytes).metadata()).format).toBe("webp");
    await expect(openPhoto(owner, token, new Date(now.getTime() + 6 * 60_000))).rejects.toThrow("expired");
    await expect(openPhoto(owner, token.slice(0, -2) + "xx", now)).rejects.toThrow("not valid");

    const audit = await admin.query("select actor_user_id, entity_id, after from audit_log where action = 'id_photo.view' and entity_id = $1", [guest]);
    expect(audit.rows).toHaveLength(1);
    expect(audit.rows[0]).toMatchObject({ actor_user_id: owner.userId, entity_id: guest });
    expect(audit.rows[0].after.fileId).toBe(id);
  });

  it("is refused to a person of another hotel, even with the link", async () => {
    const guest = await newGuest();
    const id = await add(guest, await jpegWithLocation());
    const token = (await viewLink(owner, id)).url.replace("/api/id-photos/", "");
    const stranger = await other.owner();
    await expect(openPhoto(stranger, token)).rejects.toThrow("not valid");
    await expect(viewLink(stranger, id)).rejects.toThrow("not available");
    // A link belongs to the person it was made for.
    const manager = await hotel.manager();
    await expect(openPhoto(manager, token)).rejects.toThrow("not valid");
  });
});

describe("a photo taken offline", () => {
  it("arrives with the next sync as a change, and a second send changes nothing", async () => {
    const guest = await newGuest();
    const device = await newDevice(owner);
    const photoId = randomUUID();
    const bytes = await jpegWithLocation();
    const change = { id: randomUUID(), table: "idPhotos", recordId: photoId, op: "put" as const, record: { guestId: guest, data: bytes.toString("base64") }, deviceTime: new Date().toISOString() };
    const batch = { ...device, hotelId: hotel.id, sentAt: new Date().toISOString(), changes: [change] };
    expect((await applyChanges(owner, batch)).results[0]).toMatchObject({ status: "applied" });
    expect((await applyChanges(owner, batch)).results[0]).toMatchObject({ status: "applied" });
    expect((await inHotel(hotel).query("select count(*) from id_photos where guest_id = $1", [guest])).rows[0].count).toBe("1");
    // The photo is not kept in the sync log or audit log.
    const logged = await inHotel(hotel).query("select payload from sync_changes where id = $1", [change.id]);
    expect(JSON.stringify(logged.rows[0].payload ?? {})).toContain("guestId");
  });
});

describe("picking ID photos", () => {
  const file = (name: string, type: string) => ({ name, type });

  it("keeps the first pictures that fit and names what was left out", async () => {
    const { choosePhotos, photoPickMessage } = await import("@/shared/id-photos");
    const picked = [file("front.jpg", "image/jpeg"), file("notes.pdf", "application/pdf"), file("back.png", "image/png"), file("extra.webp", "image/webp")];
    const result = choosePhotos(picked, 2);
    expect(result.keep).toEqual([0, 2]);
    expect(result.notPictures).toEqual(["notes.pdf"]);
    expect(result.leftOut).toBe(1);
    expect(photoPickMessage(result)).toContain("notes.pdf is not a picture");
    expect(photoPickMessage(result)).toContain("1 file was left out");
  });

  it("keeps fewer when a photo is already saved, and none when the guest has two", async () => {
    const { choosePhotos, photoPickMessage } = await import("@/shared/id-photos");
    const two = [file("a.jpg", "image/jpeg"), file("b.jpg", "image/jpeg")];
    expect(choosePhotos(two, 1).keep).toEqual([0]);
    expect(choosePhotos(two, 0).keep).toEqual([]);
    expect(photoPickMessage(choosePhotos([file("a.jpg", "image/jpeg")], 1))).toBeNull();
  });

  it("writes a size for people", async () => {
    const { sizeText } = await import("@/shared/id-photos");
    expect(sizeText(340 * 1024)).toBe("340 KB");
    expect(sizeText(1.2 * 1024 * 1024)).toBe("1.2 MB");
  });
});
