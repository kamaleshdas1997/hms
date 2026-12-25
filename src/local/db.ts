import Dexie, { type EntityTable } from "dexie";
import type { Booking, Room } from "@/shared/offline";
import { newId } from "./ids";

export interface OutboxEntry {
  seq?: number;
  /** Made on the device when the change is saved. The server uses it to ignore a repeat. */
  changeId: string;
  table: string;
  recordId: string;
  op: "put" | "delete";
  record?: unknown;
  createdAt: string;
}
/** A change the server refused. It stays here, shown to the person, until they dismiss it. */
export interface RefusedChange {
  id?: number;
  changeId: string;
  table: string;
  recordId: string;
  op: "put" | "delete";
  record?: unknown;
  reason: string;
  madeAt: string;
  refusedAt: string;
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
  refused!: EntityTable<RefusedChange, "id">;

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
    // 2: changes carry an id for the server, and refused changes are kept for the person.
    this.version(2)
      .stores({ outbox: "++seq, &changeId, table, recordId", refused: "++id, &changeId" })
      .upgrade((tx) =>
        tx.table("outbox").toCollection().modify((entry: Partial<OutboxEntry>) => {
          entry.changeId ??= newId();
        }),
      );
  }
}

let shared: LocalDb | undefined;
/** The one database the screens use. */
export function localDb(): LocalDb {
  return (shared ??= new LocalDb());
}
