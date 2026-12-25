import type { LocalDb, RefusedChange } from "./db";
import { newId } from "./ids";
import type { Choice } from "@/shared/sync";

/** The record the person was editing, as the server now has it, from the conflict. */
function queue(db: LocalDb, item: RefusedChange, record: Record<string, unknown>, base: Record<string, unknown> | undefined, now: Date) {
  return db.outbox.add({
    changeId: newId(), table: item.table, recordId: item.recordId, op: "put",
    record: { ...record, id: item.recordId }, ...(base ? { base } : {}),
    resolves: item.changeId, createdAt: now.toISOString(),
  });
}

/** The person keeps the other person's value: nothing to send, the item goes. */
export async function keepServerValue(db: LocalDb, item: RefusedChange, field: string): Promise<void> {
  await settle(db, item, field);
}

/** The person insists on their own value. It is sent again, starting from the server's value. */
export async function sendMyValue(db: LocalDb, item: RefusedChange, field: string, now = new Date()): Promise<void> {
  const conflict = item.conflicts?.find((c) => c.field === field);
  if (!conflict) return;
  await db.transaction("rw", db.outbox, db.refused, async () => {
    await queue(db, item, { [field]: conflict.yourValue }, { [field]: conflict.serverValue }, now);
    await settle(db, item, field);
  });
}

async function settle(db: LocalDb, item: RefusedChange, field: string) {
  const left = (item.conflicts ?? []).filter((c) => c.field !== field);
  if (left.length) await db.refused.update(item.id!, { conflicts: left });
  else await db.refused.delete(item.id!);
}

/** One of the ways the server offered to fix a refused change: apply it and send the change again. */
export async function chooseOption(db: LocalDb, item: RefusedChange, choice: Choice, now = new Date()): Promise<void> {
  if (choice.patch) {
    await db.transaction("rw", db.outbox, db.refused, async () => {
      await queue(db, item, { ...(item.record as Record<string, unknown>), ...choice.patch }, undefined, now);
      await db.refused.delete(item.id!);
    });
  } else {
    await db.refused.delete(item.id!); // "Dismiss": the person gives it up, knowingly
  }
}
