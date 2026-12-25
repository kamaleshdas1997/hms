import Dexie, { type EntityTable } from "dexie";
import type { Booking, Room } from "@/shared/offline";

export interface OutboxEntry {
  seq?: number;
  table: string;
  recordId: string;
  op: "put" | "delete";
  record?: unknown;
  createdAt: string;
}
export interface Meta {
  key: string;
  value: unknown;
}

/**
 * The database on the device. Everything the front desk screens show comes from here, and
 * everything they save goes here first, with a line in `outbox` for the server (#10).
 *
 * Changing it: never edit a version that has shipped. Add `this.version(n + 1)` with the
 * changed `stores` and, if data must move, an `upgrade`. The outbox must come through every
 * upgrade, because it holds changes the server has not seen yet (see tests/local).
 */
export class LocalDb extends Dexie {
  rooms!: EntityTable<Room, "id">;
  bookings!: EntityTable<Booking, "id">;
  prices!: EntityTable<Room, "id">;
  gstBrackets!: EntityTable<Room, "id">;
  outbox!: EntityTable<OutboxEntry, "seq">;
  meta!: EntityTable<Meta, "key">;

  constructor(name = "hms-local") {
    super(name);
    this.version(1).stores({
      rooms: "id",
      bookings: "id, checkIn, checkOut",
      prices: "id",
      gstBrackets: "id",
      outbox: "++seq, table, recordId",
      meta: "key",
    });
  }
}

let shared: LocalDb | undefined;
/** The one database the screens use. */
export function localDb(): LocalDb {
  return (shared ??= new LocalDb());
}
