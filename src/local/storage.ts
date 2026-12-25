export type StorageState =
  | { kind: "unknown" }
  | { kind: "ok"; persisted: true; used: number; quota: number }
  | { kind: "warning"; reason: "not-protected" | "low"; persisted: boolean; used: number; quota: number };

/** Warn when less than this much of the space is left, or less than 50 MB. */
export const LOW_SHARE = 0.1;
export const LOW_BYTES = 50 * 1024 * 1024;

type StorageLike = Pick<StorageManager, "persist" | "persisted" | "estimate">;

/**
 * Asks the browser not to clear the device's data when space runs short, and reports whether
 * it agreed and whether space is low. Safari and Firefox may ask the person first or say no.
 */
export async function checkStorage(storage: StorageLike | undefined = globalThis.navigator?.storage): Promise<StorageState> {
  if (!storage?.persist) return { kind: "unknown" };
  const persisted = (await storage.persisted()) || (await storage.persist());
  const { usage = 0, quota = 0 } = (await storage.estimate?.()) ?? {};
  const left = quota - usage;
  const low = quota > 0 && (left < LOW_BYTES || left / quota < LOW_SHARE);
  if (persisted && !low) return { kind: "ok", persisted: true, used: usage, quota };
  return { kind: "warning", reason: low ? "low" : "not-protected", persisted, used: usage, quota };
}

export function storageMessage(state: StorageState): string | null {
  if (state.kind !== "warning") return null;
  return state.reason === "low"
    ? "This device is running low on storage. Free some space, or changes may not be saved."
    : "The browser has not agreed to keep this app's data. Install the app, or free space on the device, so it is not cleared.";
}
