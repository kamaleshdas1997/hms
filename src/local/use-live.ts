"use client";

import { liveQuery } from "dexie";
import { useEffect, useState } from "react";

/** Reads from the device's database and updates when it changes. `undefined` until the first read. */
export function useLive<T>(read: () => Promise<T>, deps: unknown[] = []): T | undefined {
  const [value, setValue] = useState<T>();
  useEffect(() => {
    const sub = liveQuery(read).subscribe({ next: setValue, error: () => setValue(undefined) });
    return () => sub.unsubscribe();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  return value;
}
