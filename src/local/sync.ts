import type { LocalDb, OutboxEntry } from "./db";
import { newId } from "./ids";
import { MAX_BATCH, type SyncReply } from "@/shared/sync";

export type SyncOutcome =
  | { kind: "nothing" } // no hotel on this device yet
  | { kind: "done"; sent: number }
  | { kind: "offline" } // the internet did not answer: try again later
  | { kind: "login" } // the server wants a login again: the changes stay
  | { kind: "removed" } // the owner removed this device: its data must be cleared
  | { kind: "unregistered" } // the server does not know this device
  | { kind: "access-ended"; held: number } // the person lost access: the changes went to the owner, not applied
  | { kind: "limited"; waitMs: number } // the server asked this device to wait: the changes stay
  | { kind: "failed"; message: string }; // the server answered with a problem: try again later

export interface SyncDeps {
  db: LocalDb;
  /** This device's id and secret, from the vault. Tests may leave them out. */
  device?: { id: string; secret: string };
  fetch?: typeof fetch;
  now?: () => Date;
}

/** This device's id, made once. The server records which device sent each change. */
export async function deviceId(db: LocalDb): Promise<string> {
  const saved = await db.meta.get("deviceId");
  if (saved) return saved.value as string;
  const id = newId();
  await db.meta.put({ key: "deviceId", value: id });
  return id;
}

const toChange = (entry: OutboxEntry) => ({
  id: entry.changeId,
  table: entry.table,
  recordId: entry.recordId,
  op: entry.op,
  ...(entry.record ? { record: entry.record } : {}),
  ...(entry.base ? { base: entry.base } : {}),
  ...(entry.resolves ? { resolves: entry.resolves } : {}),
  deviceTime: entry.createdAt,
});

/**
 * Sends the waiting changes in the order they were made, a batch at a time. A change leaves
 * the queue only when the server has answered for it: applied, or refused (then it moves to
 * `refused` for the person to see). A lost connection, a closed app or a failed send leaves
 * the queue as it was, and sending again is safe because the server ignores ids it has seen.
 */
export async function syncNow({ db, device: known, fetch: send = fetch, now = () => new Date() }: SyncDeps): Promise<SyncOutcome> {
  const hotel = (await db.meta.get("hotel"))?.value as { id: string } | undefined;
  if (!hotel) return { kind: "nothing" };
  const device = known?.id ?? (await deviceId(db));
  const deviceSecret = known?.secret ?? "unregistered-device-secret";
  let sent = 0;

  for (;;) {
    const entries = await db.outbox.orderBy("seq").limit(MAX_BATCH).toArray();
    if (!entries.length) break;
    let reply: Response;
    try {
      reply = await send("/api/offline/sync", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ deviceId: device, deviceSecret, hotelId: hotel.id, sentAt: now().toISOString(), changes: entries.map(toChange) }),
      });
    } catch {
      return { kind: "offline" };
    }
    if (reply.status === 401) return { kind: "login" };
    if (reply.status === 429) {
      const seconds = Number(reply.headers.get("Retry-After"));
      return { kind: "limited", waitMs: Math.min(5 * 60_000, Math.max(1_000, (Number.isFinite(seconds) ? seconds : 30) * 1000)) };
    }
    if (!reply.ok) {
      const problem = (await reply.json().catch(() => null)) as { error?: string; code?: string } | null;
      if (reply.status === 403 && problem?.code === "device_removed") return { kind: "removed" };
      if (reply.status === 403 && problem?.code === "device_unknown") return { kind: "unregistered" };
      const message = problem?.error ?? "The server could not take the changes.";
      await db.meta.put({ key: "syncError", value: message });
      return { kind: "failed", message };
    }
    const body = (await reply.json()) as SyncReply;
    const byId = new Map(entries.map((e) => [e.changeId, e]));
    let answered = 0;
    await db.transaction("rw", db.outbox, db.refused, db.meta, async () => {
      for (const result of body.results) {
        const entry = byId.get(result.id);
        if (!entry) continue;
        answered++;
        const common = {
          changeId: entry.changeId, table: entry.table, recordId: entry.recordId, op: entry.op,
          // A refused photo is not kept on the device: the person takes it again.
          record: entry.table === "idPhotos" ? { guestId: (entry.record as { guestId?: string })?.guestId } : entry.record, madeAt: entry.createdAt, refusedAt: now().toISOString(),
        };
        if (result.status === "rejected") {
          await db.refused.put({
            ...common, kind: "refused", reason: result.reason ?? "The server refused this change.",
            ...(result.choices ? { choices: result.choices } : {}),
          });
        } else if (result.status === "held") {
          await db.refused.put({ ...common, kind: "held", reason: result.reason ?? "Kept for the owner to review." });
        } else if (result.conflicts?.length) {
          // Applied, except the fields where someone else's value stayed. The person picks.
          await db.refused.put({
            ...common, kind: "conflict", reason: "Someone else changed the same thing.", conflicts: result.conflicts,
          });
        }
        await db.outbox.where("changeId").equals(entry.changeId).delete();
      }
      await db.meta.bulkPut([
        { key: "lastSyncAt", value: now().toISOString() },
        { key: "clockSkewSeconds", value: body.clockSkewSeconds },
        { key: "syncError", value: null },
      ]);
    });
    sent += answered;
    if (body.accessEnded) return { kind: "access-ended", held: answered };
    if (!answered) return { kind: "failed", message: "The server did not answer for these changes." };
  }
  await db.meta.bulkPut([
    { key: "lastSyncAt", value: now().toISOString() },
    { key: "syncError", value: null },
  ]);
  return { kind: "done", sent };
}
