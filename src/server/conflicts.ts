import { AppError } from "./errors";
import type { Choice, FieldConflict } from "@/shared/sync";

/** Fields the system sets: a device never decides them. */
const SYSTEM_FIELDS = new Set(["id", "hotelId", "updatedAt"]);

/** JSON with keys in a fixed order, so the same value always reads the same (the database reorders keys). */
function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value as Record<string, unknown>).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, v]) => [k, canonical(v)]));
  }
  return value;
}

export function sameValue(a: unknown, b: unknown): boolean {
  return JSON.stringify(canonical(a)) === JSON.stringify(canonical(b));
}

/**
 * The rule for records that people edit field by field. It compares three copies:
 * `base` (what the device started from), `server` (what is there now) and `mine` (the device's).
 * - A field only this device changed is applied: changes to different fields are combined.
 * - A field both changed to the same value is already right.
 * - A field both changed to different values keeps the server's value, and is returned as a
 *   conflict for the second person to settle.
 */
export function mergeFields(
  base: Record<string, unknown> | undefined,
  server: Record<string, unknown>,
  mine: Record<string, unknown>,
): { apply: Record<string, unknown>; conflicts: FieldConflict[] } {
  const apply: Record<string, unknown> = {};
  const conflicts: FieldConflict[] = [];
  for (const [field, yourValue] of Object.entries(mine)) {
    if (SYSTEM_FIELDS.has(field)) continue;
    if (base && sameValue(base[field], yourValue)) continue; // this device did not change it
    if (sameValue(server[field], yourValue)) continue;
    if (!base || sameValue(server[field], base[field])) apply[field] = yourValue;
    else conflicts.push({ field, serverValue: server[field], yourValue });
  }
  return { apply, conflicts };
}

/**
 * For records that only grow, such as payments. A new entry is always kept, so two devices
 * adding entries both succeed. An entry that already exists is never overwritten or removed:
 * the person adds a correcting entry instead.
 */
export function assertNewEntry(existing: unknown, what: string): void {
  if (existing) {
    throw new NeedsAttention(`This ${what} was already recorded and cannot be changed. Add a correcting entry instead.`, [
      { label: "Dismiss" },
    ]);
  }
}

/**
 * A change that breaks a rule, such as a double booking. The change is not applied. It goes to the
 * person's "Needs attention" list with the reason and the ways to fix it.
 */
export class NeedsAttention extends AppError {
  constructor(
    message: string,
    readonly choices: Choice[],
  ) {
    super(message);
  }
}
