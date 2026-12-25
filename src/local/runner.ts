import { liveQuery } from "dexie";
import { localDb } from "./db";
import { syncNow } from "./sync";
import { refreshLocalData } from "./prime";

const EVERY = 30_000;
const MAX_WAIT = 5 * 60_000;

/**
 * Keeps the device in step with the server while the app is open. iPhones cannot sync in
 * the background, so it runs when the app opens, when the connection returns, when the
 * person comes back to the screen, when a change is saved, and every 30 seconds.
 * After a failure it waits longer each time, up to 5 minutes.
 */
export function startSync(): () => void {
  let running = false;
  let again = false;
  let failures = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let stopped = false;

  const schedule = (wait: number) => {
    clearTimeout(timer);
    if (!stopped) timer = setTimeout(run, wait);
  };

  async function run() {
    if (stopped) return;
    if (running) { again = true; return; }
    running = true;
    try {
      if (!navigator.onLine) return schedule(EVERY);
      const outcome = await (navigator.locks
        ? navigator.locks.request("hms-sync", { ifAvailable: true }, async (lock) => (lock ? syncNow({ db: localDb() }) : null))
        : syncNow({ db: localDb() }));
      if (outcome === null) return schedule(EVERY); // another tab is syncing
      if (outcome.kind === "offline" || outcome.kind === "failed") {
        failures++;
        return schedule(Math.min(MAX_WAIT, 5_000 * 2 ** (failures - 1)));
      }
      failures = 0;
      if (outcome.kind === "done") await refreshLocalData();
      schedule(EVERY);
    } finally {
      running = false;
      if (again) { again = false; schedule(0); }
    }
  }

  const soon = () => { failures = 0; schedule(0); };
  const visible = () => { if (document.visibilityState === "visible") soon(); };
  window.addEventListener("online", soon);
  window.addEventListener("focus", soon);
  document.addEventListener("visibilitychange", visible);
  // A saved change starts a send straight away.
  const subscription = liveQuery(() => localDb().outbox.count()).subscribe((count) => {
    if (count > 0) schedule(300);
  });
  schedule(0);

  return () => {
    stopped = true;
    clearTimeout(timer);
    subscription.unsubscribe();
    window.removeEventListener("online", soon);
    window.removeEventListener("focus", soon);
    document.removeEventListener("visibilitychange", visible);
  };
}
