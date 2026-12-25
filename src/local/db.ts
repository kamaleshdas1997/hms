import Dexie, { type EntityTable } from "dexie";
import type { Booking, Room } from "@/shared/offline";
import type { Choice, FieldConflict } from "@/shared/sync";
import { encryption } from "./encrypt";
import { newId } from "./ids";

export interface OutboxEntry {
  seq?: number;
  /** Made on the device when the change is saved. The server uses it to ignore a repeat. */
  changeId: string;
  table: string;
  recordId: string;
  op: "put" | "delete";
  record?: unknown;
  /** The record as the server last had it, so the server can tell which fields this change made. */
  base?: Record<string, unknown>;
  /** The refused or conflicting change this one answers. */
  resolves?: string;
  createdAt: string;
}
/**
 * Something the person must look at: a change the server refused (with ways to fix it), or
 * fields where another device had changed the same value. It stays until they deal with it.
 */
export interface RefusedChange {
  id?: number;
  /** Absent in version 2 rows, which are all refusals. */
  kind?: "refused" | "conflict" | "held";
  changeId: string;
  table: string;
  recordId: string;
  op: "put" | "delete";
  record?: unknown;
  reason: string;
  choices?: Choice[];
  conflicts?: FieldConflict[];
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
  roomTypes!: EntityTable<Room, "id">;
  rooms!: EntityTable<Room, "id">;
  bookings!: EntityTable<Booking, "id">;
  guests!: EntityTable<Room, "id">;
  payments!: EntityTable<Room, "id">;
  roomStatus!: EntityTable<Room, "id">;
  bills!: EntityTable<Room, "id">;
  creditNotes!: EntityTable<Room, "id">;
  prices!: EntityTable<Room, "id">;
  gstBrackets!: EntityTable<Room, "id">;
  outbox!: EntityTable<OutboxEntry, "seq">;
  meta!: EntityTable<Meta, "key">;
  refused!: EntityTable<RefusedChange, "id">;

  /** With a key, everything stored is sealed (see encrypt.ts). Without one it is plain, for tests. */
  constructor(name = "hms-local", key?: Uint8Array) {
    super(name);
    if (key) this.use(encryption(key));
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
    // 3: room types, for the rooms setup (#22).
    this.version(3).stores({ roomTypes: "id" });
    // 4: guests, kept on the device so a returning guest can be found offline (#30).
    this.version(4).stores({ guests: "id, name" });
    // 5: the money of each booking (#35).
    this.version(5).stores({ payments: "id, bookingId" });
    // 6: whether each room is clean, dirty or under repair (#40).
    this.version(6).stores({ roomStatus: "id" });
    // 7: the bill of each stay, with its GST choice (#41).
    this.version(7).stores({ bills: "id, bookingId" });
    // 8: credit notes, which only the server makes and the device keeps to show and print (#44).
    this.version(8).stores({ creditNotes: "id, billId" });
  }
}
