"use client";

import { SkeletonDesk } from "@/components/skeleton";
import Link from "next/link";
import { useEffect, useState } from "react";
import { PinPanel } from "@/local/offline-access";
import { refreshLocalData } from "@/local/prime";
import { localDb } from "@/local/vault";
import { RefusedList } from "@/local/refused-list";
import { useSyncView } from "@/local/sync-status";
import { Store } from "@/local/store";
import { checkStorage, storageMessage, type StorageState } from "@/local/storage";
import { DeskBookings, useDeskData } from "./bookings";
import { planNotice } from "@/shared/access";
import { DeskCalendar } from "./calendar";
import { DeskToday } from "./today";
import { DeskHousekeeping } from "./housekeeping";
import { DeskReports } from "./reports";
import { ONLINE_ONLY, type Snapshot } from "@/shared/offline";
import { CLOCK_WARNING_SECONDS } from "@/shared/sync";

interface View {
  hotel: Snapshot["hotel"];
  user: Snapshot["user"];
  rooms: number;
  bookings: number;
  syncedAt: string;
}

/** The screens of the front desk are parts of this one page, so that all of them open offline. */
function useHash(): [string, (hash: string) => void] {
  const [hash, setHash] = useState("");
  useEffect(() => {
    const read = () => setHash(window.location.hash.replace(/^#/, ""));
    read();
    window.addEventListener("hashchange", read);
    return () => window.removeEventListener("hashchange", read);
  }, []);
  return [hash, (next) => { window.location.hash = next; }];
}

function DeskBody() {
  const [hash, go] = useHash();
  const [view, setView] = useState<View | null | undefined>(undefined);
  const { view: sync, online } = useSyncView();
  const [storage, setStorage] = useState<StorageState>({ kind: "unknown" });

  useEffect(() => {
    const store = new Store(localDb());
    (async () => {
      // Opened before the first download finished, or for the first time: fetch it now.
      if ((await store.meta("hotel")) === undefined) await refreshLocalData();
      const [hotel, user, syncedAt] = await Promise.all([
        store.meta<Snapshot["hotel"]>("hotel"),
        store.meta<Snapshot["user"]>("user"),
        store.meta<string>("syncedAt"),
      ]);
      if (!hotel || !user || !syncedAt) return setView(null);
      const [rooms, bookings] = await Promise.all([localDb().rooms.count(), localDb().bookings.count()]);
      setView({ hotel, user, rooms, bookings, syncedAt });
      setStorage(await checkStorage());
    })().catch(() => setView(null));
  }, []);

  if (view === undefined) return <SkeletonDesk />;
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
      {sync && Math.abs(sync.clockSkewSeconds) > CLOCK_WARNING_SECONDS && (
        <p className="notice" role="alert">
          This device&apos;s clock is {Math.round(Math.abs(sync.clockSkewSeconds) / 60)} minutes {sync.clockSkewSeconds > 0 ? "behind" : "ahead of"} the server&apos;s.
          The times of changes made here are marked as unreliable. Please correct the date and time.
        </p>
      )}
      {sync?.error && <p className="notice" role="alert">Sync problem: {sync.error}</p>}
      <PlanBanner role={view.user.role} />
      <RefusedList />
      <nav aria-label="Front desk" className="tabs desk-tabs">
        <button type="button" className="secondary" aria-current={hash === "" ? "page" : undefined} onClick={() => go("")}>Overview</button>{" "}
        <button type="button" className="secondary" aria-current={hash === "today" ? "page" : undefined} onClick={() => go("today")}>Today</button>{" "}
        <button type="button" className="secondary" aria-current={hash === "rooms" ? "page" : undefined} onClick={() => go("rooms")}>Room status</button>{" "}
        <button type="button" className="secondary" aria-current={hash === "calendar" ? "page" : undefined} onClick={() => go("calendar")}>Calendar</button>{" "}
        <button type="button" className="secondary" aria-current={hash.startsWith("booking") ? "page" : undefined} onClick={() => go("bookings")}>Bookings</button>
        {view.user.role === "owner" && <>{" "}<button type="button" className="secondary" aria-current={hash === "reports" ? "page" : undefined} onClick={() => go("reports")}>Reports</button></>}
      </nav>
      {hash.startsWith("booking") && (
        <DeskBookings view={hash === "bookings" ? "list" : hash.replace(/^booking\//, "")} go={go} />
      )}
      {hash === "calendar" && <DeskCalendar go={go} />}
      {hash === "today" && <DeskToday />}
      {hash === "rooms" && <DeskHousekeeping />}
      {hash === "reports" && <DeskReports go={go} />}
      {hash === "" && <>
      <ul>
        <li>{view.rooms} rooms on this device</li>
        <li>{view.bookings} bookings on this device</li>
        <li data-testid="waiting">{sync?.waiting ?? 0} changes waiting to be sent</li>
        <li>Data from {new Date(view.syncedAt).toLocaleString()}</li>
      </ul>
      <h2>Needs the internet</h2>
      <p>{ONLINE_ONLY.join(", ")}.</p>
      </>}
      <p><Link href="/hotel">Back to the hotel pages</Link></p>
    </main>
  );
}

/** The front desk opens offline, but its data needs the person's PIN. */
export function Desk() {
  return (
    <PinPanel>
      <DeskBody />
    </PinPanel>
  );
}

/** The plan's end approaching or passed, worked out on the device so it also shows offline. */
function PlanBanner({ role }: { role: string }) {
  const data = useDeskData();
  const note = data?.access ? planNotice(data.access, role === "owner" ? "owner" : "manager") : null;
  return note ? <p className="notice warning" role="alert">{note}</p> : null;
}
