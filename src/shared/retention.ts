export const RETENTION_OFF_WARNING =
  "ID photos are not deleted automatically, because no retention period is set. Choose how many days after checkout they are kept.";

export const MAX_RETENTION_DAYS = 3650;

/** The moment before which a checkout makes a photo expired, or null while the period is off. */
export function retentionCutoff(days: number | null, now: Date): Date | null {
  return days === null ? null : new Date(now.getTime() - days * 86_400_000);
}

/** Which waiting changes are ID photos kept on a device past the period. They are erased there too. */
export function expiredWaitingPhotos(waiting: { changeId: string; table: string; createdAt: string }[], days: number | null, now: Date): string[] {
  const cutoff = retentionCutoff(days, now);
  if (!cutoff) return [];
  return waiting.filter((w) => w.table === "idPhotos" && new Date(w.createdAt) < cutoff).map((w) => w.changeId);
}
