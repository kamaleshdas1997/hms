import { liveQuery } from "dexie";
import { syncNow } from "./sync";
import { refreshLocalData } from "./prime";
import { getUser, isExpired, localDb, lock, markOnline, setPending, wipeUser } from "./vault";

const EVERY = 30_000;
/** The device asks whether anything changed at most this often when it has sent nothing. */
const ASK_EVERY = 5 * 60_000;
const MAX_WAIT = 5 * 60_000;

/**
 * Keeps the device in step with the server while the app is open. iPhones cannot sync in
 * the background, so it runs when the app opens, when the connection returns, when the
 * person comes back to the screen, when a change is saved, and every 30 seconds.
 * After a failure it waits longer each time, up to 5 minutes.
 */
export function startSync(userId: string): () => void {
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
      const user = await getUser(userId);
      if (!user) return;
      // Offline access ends after a set number of days without a sync: back to the login.
      if (isExpired(user)) return lock();
      if (!navigator.onLine) return schedule(EVERY);
      const device = { id: user.deviceId, secret: user.deviceSecret };
      const outcome = await (navigator.locks
        ? navigator.locks.request("hms-sync", { ifAvailable: true }, async (held) => (held ? syncNow({ db: localDb(), device }) : null))
        : syncNow({ db: localDb(), device }));
      if (outcome === null) return schedule(EVERY); // another tab is syncing
      if (outcome.kind === "removed" || outcome.kind === "access-ended") return void (await wipeUser(userId)); // nothing is kept
      if (outcome.kind === "login" || outcome.kind === "unregistered") return schedule(EVERY);
      if (outcome.kind === "limited") return schedule(outcome.waitMs); // asked to wait: not a failure, and the changes stay
      if (outcome.kind === "offline" || outcome.kind === "failed") {
        failures++;
        return schedule(Math.min(MAX_WAIT, 5_000 * 2 ** (failures - 1)));
      }
      failures = 0;
      if (outcome.kind === "done") {
        await markOnline(userId);
        // After changes were sent, to pick up other people's work. Otherwise only now and then, and when the person comes back
        // to the screen after a while. refreshLocalData first asks whether anything changed, and downloads only if so.
        const last = Date.parse(String((await localDb().meta.get("syncedAt"))?.value ?? ""));
        if (outcome.sent > 0 || !Number.isFinite(last) || Date.now() - last >= ASK_EVERY) await refreshLocalData();
      }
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
    void setPending(userId, count);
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
