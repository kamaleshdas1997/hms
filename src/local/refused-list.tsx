"use client";

import { liveQuery } from "dexie";
import { useEffect, useState } from "react";
import type { RefusedChange } from "./db";
import { localDb } from "./vault";
import { chooseOption, keepServerValue, sendMyValue } from "./resolve";

const show = (value: unknown) => (typeof value === "string" ? value : JSON.stringify(value));

/** Things the person must look at. They stay here until dealt with, so nothing is lost silently. */
export function RefusedList() {
  const [items, setItems] = useState<RefusedChange[]>([]);
  useEffect(() => {
    const sub = liveQuery(() => localDb().refused.orderBy("id").toArray()).subscribe(setItems);
    return () => sub.unsubscribe();
  }, []);
  if (!items.length) return null;
  const db = localDb();
  return (
    <section id="needs-attention" aria-label="Needs attention">
      <h2>Needs attention</h2>
      <p>The server did not accept these as they were. Nothing was lost: the details are below.</p>
      <ul className="attention">
        {items.map((item) =>
          item.kind === "conflict" ? (
            <li key={item.id} className="card">
              <strong>Someone else changed {item.table} {item.recordId.slice(0, 8)} too.</strong> The other value was kept.
              {item.conflicts?.map((c) => (
                <div key={c.field} className="conflict">
                  <span>{c.field}: theirs <b>{show(c.serverValue)}</b>, yours <b>{show(c.yourValue)}</b></span>
                  <button type="button" className="secondary" onClick={() => void keepServerValue(db, item, c.field)}>
                    Keep theirs
                  </button>
                  <button type="button" onClick={() => void sendMyValue(db, item, c.field)}>
                    Use mine
                  </button>
                </div>
              ))}
            </li>
          ) : (
            <li key={item.id} className="card">
              <strong>
                {item.op === "delete" ? "Removing" : "Saving"} {item.table} {item.recordId.slice(0, 8)}
              </strong>{" "}
              made {new Date(item.madeAt).toLocaleString()}: {item.reason}
              {(item.choices?.length ? item.choices : [{ label: "Dismiss" }]).map((choice) => (
                <button key={choice.label} type="button" className="secondary" onClick={() => void chooseOption(db, item, choice)}>
                  {choice.label}
                </button>
              ))}
            </li>
          ),
        )}
      </ul>
    </section>
  );
}
