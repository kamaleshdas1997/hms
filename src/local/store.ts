import { expiredWaitingPhotos } from "@/shared/retention";
import type { LocalDb } from "./db";
import { newId } from "./ids";
import { DATA_TABLES, inWindow, keepWindow, type DataTable, type Snapshot } from "@/shared/offline";

type Record_ = { id: string; hotelId: string; updatedAt: string; [field: string]: unknown };

/**
 * The one way screens read and save hotel data. Reading never waits for the internet.
 * Saving writes the record and a line for the server in one step, so a change is never
 * saved without being queued, or queued without being saved.
 */
export class Store {
  constructor(
    private readonly db: LocalDb,
    private readonly clock: () => Date = () => new Date(),
  ) {}

  list<T extends Record_ = Record_>(table: DataTable): Promise<T[]> {
    return this.db[table].toArray() as unknown as Promise<T[]>;
  }

  get<T extends Record_ = Record_>(table: DataTable, id: string): Promise<T | undefined> {
    return this.db[table].get(id) as unknown as Promise<T | undefined>;
  }

  /** Saves a new or changed record. A new one gets an id that is unique across devices. */
  async save<T extends Record_>(table: DataTable, data: Omit<T, "id" | "updatedAt" | "hotelId"> & { id?: string }): Promise<T> {
    const hotelId = await this.hotelId();
    const record = { ...data, id: data.id ?? newId(), hotelId, updatedAt: this.clock().toISOString() } as unknown as T;
    await this.db.transaction("rw", this.db[table], this.db.outbox, async () => {
      // What the server last had: the record before the first change still waiting, or as it is now.
      const first = await this.db.outbox.where("recordId").equals(record.id).first();
      const known = first ? first.base : ((await this.db[table].get(record.id)) as Record<string, unknown> | undefined);
      await this.db[table].put(record);
      await this.db.outbox.add({
        changeId: newId(), table, recordId: record.id, op: "put", record,
        ...(known ? { base: known } : {}), createdAt: record.updatedAt,
      });
    });
    return record;
  }

  async remove(table: DataTable, id: string): Promise<void> {
    await this.db.transaction("rw", this.db[table], this.db.outbox, async () => {
      await this.db[table].delete(id);
      await this.db.outbox.add({
        changeId: newId(), table, recordId: id, op: "delete", createdAt: this.clock().toISOString(),
      });
    });
  }

  /** False while a change to this record is still waiting for the server: show "not confirmed yet". */
  async isConfirmed(id: string): Promise<boolean> {
    return (await this.db.outbox.where("recordId").equals(id).count()) === 0;
  }

  pendingCount(): Promise<number> {
    return this.db.outbox.count();
  }

  async meta<T>(key: string): Promise<T | undefined> {
    return (await this.db.meta.get(key))?.value as T | undefined;
  }

  private async hotelId(): Promise<string> {
    const hotel = await this.meta<Snapshot["hotel"]>("hotel");
    if (!hotel) throw new Error("This device has no hotel yet. Log in online once first.");
    return hotel.id;
  }

  /**
   * Replaces the device's copy with a fresh snapshot. Records with a change waiting for the
   * server are left as they are, and so are their bookings outside the window.
   * A device that holds another hotel's data with changes waiting refuses.
   */
  async applySnapshot(snapshot: Snapshot): Promise<void> {
    const window = keepWindow(this.clock(), snapshot.hotel.timeZone);
    await this.db.transaction("rw", [...DATA_TABLES.map((t) => this.db[t]), this.db.outbox, this.db.meta], async () => {
      const current = await this.meta<Snapshot["hotel"]>("hotel");
      const waiting = await this.db.outbox.toArray();
      if (current && current.id !== snapshot.hotel.id) {
        if (waiting.length) throw new Error("This device still has changes to send for another hotel.");
        for (const table of DATA_TABLES) await this.db[table].clear();
      }
      const pending = (table: DataTable) => new Set(waiting.filter((w) => w.table === table).map((w) => w.recordId));
      for (const table of DATA_TABLES) {
        const keep = pending(table);
        const fresh = (snapshot[table] as Record_[]).filter(
          (r) => !keep.has(r.id) && (table !== "bookings" || inWindow(r as never, window)),
        );
        const stale = (await this.db[table].toCollection().primaryKeys()).filter((id) => !keep.has(id));
        await this.db[table].bulkDelete(stale);
        await this.db[table].bulkPut(fresh as never[]);
      }
      // ID photos still waiting on this device past the retention period are erased here too.
      const days = (snapshot.settings.find((s) => s.key === "photoRetention")?.value as { days: number | null } | undefined)?.days ?? null;
      const expired = expiredWaitingPhotos(waiting, days, new Date(snapshot.takenAt));
      if (expired.length) await this.db.outbox.where("changeId").anyOf(expired).delete();
      await this.db.meta.bulkPut([
        { key: "hotel", value: snapshot.hotel },
        { key: "user", value: snapshot.user },
        { key: "permissions", value: snapshot.permissions },
        { key: "settings", value: snapshot.settings },
        { key: "syncedAt", value: snapshot.takenAt },
        // Asked for before the next download: if the hotel still has this number, nothing needs downloading.
        { key: "dataVersion", value: snapshot.dataVersion ?? null },
      ]);
    });
  }
}
