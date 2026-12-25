"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { localDb } from "@/local/db";
import { refreshLocalData } from "@/local/prime";
import { Store } from "@/local/store";
import { checkStorage, storageMessage, type StorageState } from "@/local/storage";
import { ONLINE_ONLY, type Snapshot } from "@/shared/offline";

interface View {
  hotel: Snapshot["hotel"];
  user: Snapshot["user"];
  rooms: number;
  bookings: number;
  waiting: number;
  syncedAt: string;
}

export function Desk() {
  const [view, setView] = useState<View | null | undefined>(undefined);
  const [online, setOnline] = useState(true);
  const [storage, setStorage] = useState<StorageState>({ kind: "unknown" });

  useEffect(() => {
    const store = new Store(localDb());
    const update = () => setOnline(navigator.onLine);
    update();
    window.addEventListener("online", update);
    window.addEventListener("offline", update);
    (async () => {
      // Opened before the first download finished, or for the first time: fetch it now.
      if ((await store.meta("hotel")) === undefined) await refreshLocalData();
      const [hotel, user, syncedAt] = await Promise.all([
        store.meta<Snapshot["hotel"]>("hotel"),
        store.meta<Snapshot["user"]>("user"),
        store.meta<string>("syncedAt"),
      ]);
      if (!hotel || !user || !syncedAt) return setView(null);
      const [rooms, bookings, waiting] = await Promise.all([
        localDb().rooms.count(),
        localDb().bookings.count(),
        store.pendingCount(),
      ]);
      setView({ hotel, user, rooms, bookings, waiting, syncedAt });
      setStorage(await checkStorage());
    })().catch(() => setView(null));
    return () => {
      window.removeEventListener("online", update);
      window.removeEventListener("offline", update);
    };
  }, []);

  if (view === undefined) return <main><p>Opening…</p></main>;
  if (view === null) {
    return (
      <main className="narrow">
        <h1>Front desk</h1>
        <p>This device has no hotel data yet. Log in once with the internet on.</p>
        <Link href="/login">Log in</Link>
      </main>
    );
  }
  const warning = storageMessage(storage);
  return (
    <main>
      <h1>Front desk: {view.hotel.name}</h1>
      <p role="status" data-testid="connection">
        {online ? "Online. Changes are sent to the server." : "Offline. Changes are saved on this device and sent when the internet returns."}
      </p>
      {warning && <p className="notice" role="alert">{warning}</p>}
      <ul>
        <li>{view.rooms} rooms on this device</li>
        <li>{view.bookings} bookings on this device</li>
        <li data-testid="waiting">{view.waiting} changes waiting to be sent</li>
        <li>Data from {new Date(view.syncedAt).toLocaleString()}</li>
      </ul>
      <h2>Needs the internet</h2>
      <p>{ONLINE_ONLY.join(", ")}.</p>
      <p><Link href="/hotel">Back to the hotel pages</Link></p>
    </main>
  );
}
