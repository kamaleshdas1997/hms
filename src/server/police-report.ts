import ExcelJS from "exceljs";
import sharp from "sharp";
import { and, asc, count, eq, gte, inArray, isNull, lte, sql } from "drizzle-orm";
import { recordAudit } from "./audit";
import { assertReady, scopeOf, type Actor } from "./auth";
import { readTogether, withDb } from "./db";
import { AppError, ForbiddenError } from "./errors";
import { loadBookings } from "./bookings";
import { decrypt } from "./id-photos";
import { bookingNights, bookings as bookingsTable, guests as guestsTable, idPhotos } from "./schema";
import { openText } from "./id-secret";
import { assertHistoryAllowed } from "./limits";
import { photoStoreFor, type PhotoStore } from "./photo-store";
import { listRooms } from "./rooms";
import { readSignatures } from "./signatures";
import {
  POLICE_COLUMNS, PICTURE_COLUMNS, REPORT_PICTURE_SIDE, ROWS_PER_PART, monthName, monthRange, partCount, policeFilename, policeRows,
  type PoliceGuest, type PoliceRow,
} from "@/shared/police-report";

/** Bookings that were stayed in: the guests were in the hotel, so the register must have them. */
const STAYED = ["checked_in", "checked_out"];

function allowed(actor: Actor, month: string) {
  assertReady(actor);
  if (!actor.hotel) throw new AppError("Choose a hotel first.");
  // The report holds full ID numbers, ID photos and signatures: only people who may view IDs.
  if (!actor.permissions.has("guest.view_id")) throw new ForbiddenError("You do not have permission to make the police register.");
  const range = monthRange(month);
  if (!range) throw new AppError("Choose a month.");
  return { hotel: actor.hotel, range };
}

/** Bookings that were stayed in, with a night in the range. The date columns are plain "YYYY-MM-DD" text. */
const stayedIn = (range: { from: string; to: string }) => and(
  inArray(bookingsTable.status, STAYED),
  sql`exists (select 1 from ${bookingNights} where ${bookingNights.bookingId} = ${bookingsTable.id} and ${bookingNights.night} >= ${range.from} and ${bookingNights.night} <= ${range.to})`,
);

/** How many bookings the month has and how many files they make. Cheap: it counts, and reads no picture. */
export async function policeReportInfo(actor: Actor, month: string): Promise<{ bookings: number; parts: number }> {
  const { range } = allowed(actor, month);
  await assertHistoryAllowed(actor, range);
  const bookings = await withDb(scopeOf(actor), (db) => db.select({ n: count() }).from(bookingsTable).where(stayedIn(range)).then((r) => r[0]?.n ?? 0), { retry: true });
  return { bookings, parts: partCount(bookings) };
}

/** Runs `work` on every item, a few at a time: each is a request to storage, and a hundred at once would be too many. */
async function mapLimit<T, R>(items: T[], limit: number, work: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await work(items[i]!);
    }
  }));
  return out;
}

/** An ID photo as the file wants it: a JPEG of 480 px, because Excel does not take WebP. */
async function pictureFor(store: PhotoStore, path: string): Promise<{ buffer: Buffer; width: number; height: number } | null> {
  try {
    const original = decrypt(await store.get(path));
    const { data, info } = await sharp(original).resize({ width: REPORT_PICTURE_SIDE, height: REPORT_PICTURE_SIDE, fit: "inside", withoutEnlargement: true }).flatten({ background: "#ffffff" }).jpeg({ quality: 70 }).toBuffer({ resolveWithObject: true });
    return { buffer: data, width: info.width, height: info.height };
  } catch {
    return null; // a picture that cannot be read leaves its cell empty; the row stays
  }
}

export interface PoliceReportFile { bytes: Uint8Array; filename: string; rows: number; part: number; parts: number }

/**
 * One file of the monthly police register: one row per booking that was stayed in during the month, with the main guest's
 * details, full ID number, ID photos and signature. The month is made in parts of ROWS_PER_PART bookings, so that no file is huge.
 * Nothing is kept: the file is built for this request and the picture copies are made here.
 */
export async function buildPoliceReport(actor: Actor, month: string, part = 1, now = new Date()): Promise<PoliceReportFile> {
  const { hotel, range } = allowed(actor, month);
  await assertHistoryAllowed(actor, range);

  const loaded = await readTogether(scopeOf(actor), async () => {
    const ids = (await withDb(scopeOf(actor), (db) =>
      db.select({ id: bookingsTable.id }).from(bookingsTable).where(stayedIn(range)).orderBy(asc(bookingsTable.checkIn), asc(bookingsTable.id)),
    )).map((b) => b.id);
    const parts = partCount(ids.length);
    if (!Number.isInteger(part) || part < 1 || part > parts) throw new AppError(`This month has ${parts} ${parts === 1 ? "file" : "files"}.`);
    const slice = ids.slice((part - 1) * ROWS_PER_PART, part * ROWS_PER_PART);
    // One read of each kind for the whole file, never one per booking.
    const bookings = slice.length ? await withDb(scopeOf(actor), (db) => loadBookings(db, inArray(bookingsTable.id, slice))) : [];
    const guestIds = [...new Set(bookings.flatMap((b) => b.guests.map((g) => g.guestId)))];
    const guests = guestIds.length ? await withDb(scopeOf(actor), (db) => db.select().from(guestsTable).where(inArray(guestsTable.id, guestIds))) : [];
    const photos = guestIds.length
      ? await withDb(scopeOf(actor), (db) => db.select({ guestId: idPhotos.guestId, storagePath: idPhotos.storagePath }).from(idPhotos).where(and(inArray(idPhotos.guestId, guestIds), isNull(idPhotos.deletedAt))).orderBy(asc(idPhotos.guestId), asc(idPhotos.slot)))
      : [];
    const signatures = await withDb(scopeOf(actor), (db) => readSignatures(db, slice));
    const rooms = await listRooms(actor);
    return { parts, bookings, guests, photos, signatures, rooms };
  }, { timeoutMs: 60_000 });

  const roomNumber = new Map(loaded.rooms.map((r) => [r.id, r.number]));
  const guestMap = new Map<string, PoliceGuest>(loaded.guests.map((g) => [g.id, {
    id: g.id, name: g.name, phone: g.phone, address: g.address, nationality: g.nationality, idType: g.idType, idTypeOther: g.idTypeOther,
    idNumber: g.idNumberEnc ? openText(g.idNumberEnc) : "", passportNo: g.passportNo, visaNo: g.visaNo, visaType: g.visaType,
  }]));
  const rows = policeRows(
    loaded.bookings.map((b) => ({
      id: b.id, guestName: b.guestName, guestPhone: b.guestPhone, guestAddress: b.guestAddress,
      checkIn: b.checkIn, checkOut: b.checkOut,
      nights: [...b.nights].sort((x, y) => x.night.localeCompare(y.night)).map((n) => ({ roomId: n.roomId })), guests: b.guests.map((g) => ({ guestId: g.guestId, main: g.isMain })),
    })),
    guestMap, (id) => roomNumber.get(id) ?? "?", (part - 1) * ROWS_PER_PART + 1,
  );

  // The pictures: up to 2 ID photos of each row's main guest, made 480 px, a few at a time.
  const pathsOf = new Map<string, string[]>();
  for (const p of loaded.photos) pathsOf.set(p.guestId, [...(pathsOf.get(p.guestId) ?? []), p.storagePath]);
  const store = photoStoreFor(scopeOf(actor)); // one store for the whole file: the hotel's setting is read once
  const pictures = await mapLimit(rows, 8, async (row) => (row.guestId ? await Promise.all((pathsOf.get(row.guestId) ?? []).slice(0, 2).map((path) => pictureFor(store, path))) : []));

  const bytes = await writeWorkbook(rows, pictures, loaded.signatures, { hotel: hotel.name, month, part, parts: loaded.parts, by: actor.name, now });
  await withDb(scopeOf(actor), (db) =>
    recordAudit(db, { actorId: actor.userId, hotelId: hotel.id, action: "report.police_export", entityType: "hotel", entityId: hotel.id, after: { month, part, rows: rows.length } }),
  );
  return { bytes, filename: policeFilename(hotel.name, month, part, loaded.parts), rows: rows.length, part, parts: loaded.parts };
}

type Picture = { buffer: Buffer; width: number; height: number } | null;

/** The workbook: a sheet of rows with the pictures in their cells, and a short sheet that says what this file is. */
export async function writeWorkbook(
  rows: PoliceRow[], pictures: Picture[][], signatures: Map<string, Uint8Array>,
  about: { hotel: string; month: string; part: number; parts: number; by: string; now: Date },
): Promise<Uint8Array> {
  const book = new ExcelJS.Workbook();
  book.creator = "Hotel management";
  book.created = about.now;
  const sheet = book.addWorksheet("Police register", { views: [{ state: "frozen", ySplit: 1 }] });
  const columns = [...POLICE_COLUMNS.map((c) => ({ key: c.key as string, header: c.header, width: c.width })), ...PICTURE_COLUMNS.map((c, i) => ({ key: `picture${i}`, header: c.header, width: c.width }))];
  sheet.columns = columns;
  const header = sheet.getRow(1);
  header.font = { bold: true };
  header.alignment = { vertical: "middle", wrapText: true };
  header.height = 22;
  const firstPicture = POLICE_COLUMNS.length; // zero-based column of the first picture
  const SHOWN_WIDTH = 150;
  const SHOWN_HEIGHT = 96;

  rows.forEach((row, i) => {
    const r = sheet.addRow({ ...row, signature: undefined });
    r.alignment = { vertical: "top", wrapText: true };
    const files = pictures[i] ?? [];
    const sign = signatures.get(row.bookingId);
    r.height = files.some(Boolean) || sign ? 78 : 20;
    const place = (picture: Picture, column: number) => {
      if (!picture) return;
      const scale = Math.min(SHOWN_WIDTH / picture.width, SHOWN_HEIGHT / picture.height, 1);
      const id = book.addImage({ buffer: picture.buffer as unknown as ExcelJS.Buffer, extension: "jpeg" });
      sheet.addImage(id, { tl: { col: column + 0.05, row: r.number - 1 + 0.05 }, ext: { width: Math.round(picture.width * scale), height: Math.round(picture.height * scale) } });
    };
    place(files[0] ?? null, firstPicture);
    place(files[1] ?? null, firstPicture + 1);
    if (sign) {
      const id = book.addImage({ buffer: Buffer.from(sign) as unknown as ExcelJS.Buffer, extension: "png" });
      sheet.addImage(id, { tl: { col: firstPicture + 2 + 0.05, row: r.number - 1 + 0.05 }, ext: { width: 140, height: 56 } });
    } else {
      r.getCell(firstPicture + 3).value = "Not signed";
    }
  });

  const info = book.addWorksheet("About");
  info.columns = [{ width: 22 }, { width: 60 }];
  info.addRows([
    ["Hotel", about.hotel], ["Month", monthName(about.month)], ["File", `${about.part} of ${about.parts}`], ["Bookings in this file", rows.length],
    ["Made by", about.by], ["Made on", about.now.toISOString()],
    ["Note", "Bookings of guests who stayed during the month. ID photos are shown smaller than the saved ones. Handle this file as confidential."],
  ]);
  info.getColumn(1).font = { bold: true };
  return new Uint8Array(await book.xlsx.writeBuffer());
}
