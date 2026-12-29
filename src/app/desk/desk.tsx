"use client";

import { DeskSkeleton } from "@/components/desk-skeleton";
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
import { SHOW_OFFLINE } from "@/shared/features";
import { DeskOverview } from "./overview";
import { AuthPage, Button, LinkButton, Notice, Tabs } from "@/components/ui";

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
  const [rawHash, go] = useHash();
  // OFFLINE MODE IS OFF: the desk sits in the menu's page, and the view with nothing chosen is Today.
  const hash = !SHOW_OFFLINE && rawHash === "" ? "today" : rawHash;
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

  if (view === undefined) return <DeskSkeleton />;
  if (view === null) {
    return (
      <AuthPage>
        <h1>Front desk</h1>
        <p>This device has no hotel data yet. Log in once with the internet on.</p>
        <Link href="/login">Log in</Link>
      </AuthPage>
    );
  }
  const warning = storageMessage(storage);
  // In the menu's page the shell already has a <main>, a title and the links of the views, so the desk adds none of them.
  const Page = SHOW_OFFLINE ? "main" : "div";
  return (
    <Page className={SHOW_OFFLINE ? "desk-page mx-auto w-full max-w-6xl px-5 pb-16 pt-6 max-md:pb-32 md:px-8 md:pt-8" : "desk-page"}>
      {SHOW_OFFLINE && <div className="mb-5 flex flex-wrap items-start justify-between gap-x-4 gap-y-3">
        <div className="min-w-0">
          <h1 className="m-0">Front desk: {view.hotel.name}</h1>
          {SHOW_OFFLINE && (
            <p
              role="status"
              data-testid="connection"
              className={`mt-2 mb-0 inline-block rounded-full px-3 py-1 text-sm font-medium ${online ? "bg-accent-100 text-accent-900" : "border border-warn-300 bg-warn-50 text-warn-800"}`}
            >
              {online ? "Online. Changes are sent to the server." : "Offline. Changes are saved on this device and sent when the internet returns."}
            </p>
          )}
        </div>
        <LinkButton href="/hotel" variant="secondary">Back to the hotel pages</LinkButton>
      </div>}
      {SHOW_OFFLINE && warning && <Notice role="alert">{warning}</Notice>}
      {SHOW_OFFLINE && sync && Math.abs(sync.clockSkewSeconds) > CLOCK_WARNING_SECONDS && (
        <Notice role="alert">
          This device&apos;s clock is {Math.round(Math.abs(sync.clockSkewSeconds) / 60)} minutes {sync.clockSkewSeconds > 0 ? "behind" : "ahead of"} the server&apos;s.
          The times of changes made here are marked as unreliable. Please correct the date and time.
        </Notice>
      )}
      {sync?.error && <Notice role="alert">Sync problem: {sync.error}</Notice>}
      <PlanBanner role={view.user.role} />
      <RefusedList />
      {SHOW_OFFLINE && <Tabs className="desk-tabs max-md:flex-nowrap max-md:overflow-x-auto max-md:mb-0" aria-label="Front desk">
        <Button variant="secondary" type="button" aria-current={hash === "" ? "page" : undefined} onClick={() => go("")}>Overview</Button>{" "}
        <Button variant="secondary" type="button" aria-current={hash === "today" ? "page" : undefined} onClick={() => go("today")}>Today</Button>{" "}
        <Button variant="secondary" type="button" aria-current={hash === "rooms" ? "page" : undefined} onClick={() => go("rooms")}>Room status</Button>{" "}
        <Button variant="secondary" type="button" aria-current={hash === "calendar" ? "page" : undefined} onClick={() => go("calendar")}>Calendar</Button>{" "}
        <Button variant="secondary" type="button" aria-current={hash.startsWith("booking") ? "page" : undefined} onClick={() => go("bookings")}>Bookings</Button>
        {view.user.role === "owner" && <>{" "}<Button variant="secondary" type="button" aria-current={hash === "reports" ? "page" : undefined} onClick={() => go("reports")}>Reports</Button></>}
      </Tabs>}
      {hash.startsWith("booking") && (
        <DeskBookings view={hash === "bookings" ? "list" : hash.replace(/^booking\//, "")} go={go} />
      )}
      {hash === "calendar" && <DeskCalendar go={go} />}
      {hash === "today" && <DeskToday />}
      {hash === "rooms" && <DeskHousekeeping />}
      {hash === "reports" && <DeskReports go={go} />}
      {hash === "" && <>
        <DeskOverview />
        {SHOW_OFFLINE && (
          <ul className="my-8 grid list-none gap-3 p-0 sm:grid-cols-2 [&>li]:rounded-xl [&>li]:border [&>li]:border-line [&>li]:bg-surface [&>li]:p-4 [&>li]:shadow-card">
            <li data-testid="waiting">{sync?.waiting ?? 0} changes waiting to be sent</li>
            <li>Data from {new Date(view.syncedAt).toLocaleString()}</li>
          </ul>
        )}
        {SHOW_OFFLINE && <><h2>Needs the internet</h2><p>{ONLINE_ONLY.join(", ")}.</p></>}
      </>}
    </Page>
  );
}

/** The front desk opens offline, but its data needs the person's PIN. */
export function Desk({ who }: { who?: { userId: string; name: string; hotelId: string } }) {
  return (
    <PinPanel who={who}>
      <DeskBody />
    </PinPanel>
  );
}

/** The plan's end approaching or passed, worked out on the device so it also shows offline. */
function PlanBanner({ role }: { role: string }) {
  const data = useDeskData();
  const note = data?.access ? planNotice(data.access, role === "owner" ? "owner" : "manager") : null;
  return note ? <Notice tone="warning" role="alert">{note}</Notice> : null;
}
