/**
 * A small cache for data that is the same for every hotel and every person: the GST brackets and the plans' own terms.
 * It is kept in memory, so each running copy of the app has its own. An edit clears the cache of the copy that took it
 * at once, and the others catch up within `TTL_MS`. Nothing else may be cached here: a hotel's bookings, payments, bills,
 * guests, reports, permissions and plan are read from the database every time, because a stale copy of those would
 * show a person something that is no longer true, and a shared key would show one hotel's data to another.
 * `tests/queries.test.ts` fails when a file other than the ones listed there uses it.
 */
const TTL_MS = 60_000;

const kept = new Map<string, { at: number; value: unknown }>();
const loading = new Map<string, Promise<unknown>>();
/** Bumped by every clear, so a read that began before a clear cannot put its older answer back. */
let generation = 0;

/** The value for `key`, loaded by `load` when it is missing or older than a minute. Callers get their own copy. */
export async function cached<T>(key: string, load: () => Promise<T>, now = Date.now()): Promise<T> {
  const hit = kept.get(key);
  if (hit && now - hit.at < TTL_MS) return structuredClone(hit.value) as T;
  let pending = loading.get(key) as Promise<T> | undefined;
  if (!pending) {
    const started = generation;
    pending = load()
      .then((value) => {
        if (started === generation) kept.set(key, { at: now, value: structuredClone(value) });
        return value;
      })
      .finally(() => loading.delete(key));
    loading.set(key, pending);
  }
  return structuredClone(await pending);
}

/** Call after an edit has been saved. */
export function clearCache(): void {
  generation += 1;
  kept.clear();
  loading.clear();
}
