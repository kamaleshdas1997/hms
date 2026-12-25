"use client";

import { liveQuery } from "dexie";
import { useEffect, useState } from "react";
import { localDb, type RefusedChange } from "./db";

/** Changes the server refused. They stay here until the person has seen them and dismisses them. */
export function RefusedList() {
  const [items, setItems] = useState<RefusedChange[]>([]);
  useEffect(() => {
    const sub = liveQuery(() => localDb().refused.orderBy("id").toArray()).subscribe(setItems);
    return () => sub.unsubscribe();
  }, []);
  if (!items.length) return null;
  return (
    <section id="needs-attention" aria-label="Needs attention">
      <h2>Needs attention</h2>
      <p>The server did not accept these changes. Nothing was lost: the details are below.</p>
      <ul>
        {items.map((item) => (
          <li key={item.id}>
            <strong>
              {item.op === "delete" ? "Removing" : "Saving"} {item.table} {item.recordId.slice(0, 8)}
            </strong>{" "}
            made {new Date(item.madeAt).toLocaleString()}: {item.reason}
            <button type="button" className="secondary" onClick={() => void localDb().refused.delete(item.id!)}>
              Dismiss
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
