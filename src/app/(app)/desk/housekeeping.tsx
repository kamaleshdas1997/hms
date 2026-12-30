"use client";

import { SkeletonPanel } from "@/components/skeleton";
import { useState } from "react";
import { Store } from "@/local/store";
import { localDb } from "@/local/vault";
import { dayOf } from "@/shared/offline";
import { bookingsAffected, ROOM_STATUS_LABEL, type RoomStatusName, type RoomStatusRecord } from "@/shared/room-status";
import { useDeskData, type Data } from "./bookings";
import { toast } from "sonner";
import { CircleAlert, LoaderCircle, Sparkles, Wrench, type LucideIcon } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/shadcn/dialog";
import { Button, Labeled, Notice, PageHeader } from "@/components/ui";
import { cn } from "@/lib/utils";

/** Marks a room's state on the device. The latest change wins when devices meet at the server. */
export function setRoomState(roomId: string, status: RoomStatusName, extra: { note?: string; repairFrom?: string; repairTo?: string } = {}) {
  return new Store(localDb()).save("roomStatus", {
    id: roomId, status, note: extra.note ?? "", repairFrom: extra.repairFrom ?? null, repairTo: extra.repairTo ?? null, changedAt: new Date().toISOString(),
  } as never);
}

export function DeskHousekeeping() {
  const data = useDeskData();
  if (!data || !data.hotel) return <SkeletonPanel kind="tiles" label="Opening room status…" />;
  return <Body data={data} />;
}

/** How each state looks: its icon, the colour of the strip along the top of a room's tile, its badge, and its chosen button. */
const LOOK: Record<RoomStatusName, { icon: LucideIcon; strip: string; badge: string; active: string }> = {
  clean: { icon: Sparkles, strip: "bg-emerald-500", badge: "bg-emerald-50 text-emerald-800 ring-emerald-200", active: "bg-emerald-600 text-white hover:bg-emerald-600" },
  dirty: { icon: CircleAlert, strip: "bg-amber-500", badge: "bg-amber-50 text-amber-900 ring-amber-200", active: "bg-amber-500 text-white hover:bg-amber-500" },
  repair: { icon: Wrench, strip: "bg-red-500", badge: "bg-red-50 text-red-800 ring-red-200", active: "bg-red-600 text-white hover:bg-red-600" },
};
const FILTERS = [{ value: "all", label: "All rooms" }, { value: "clean", label: "Clean" }, { value: "dirty", label: "Dirty" }, { value: "repair", label: "Under repair" }] as const;

function Body({ data }: { data: Data }) {
  const canMark = data.permissions.includes("room.status");
  const today = dayOf(new Date(), data.hotel!.timeZone);
  const [repairing, setRepairing] = useState<string | null>(null);
  const [filter, setFilter] = useState<(typeof FILTERS)[number]["value"]>("all");
  const rooms = [...data.rooms].filter((r) => !r.hidden).sort((a, b) => a.number.localeCompare(b.number, undefined, { numeric: true }));
  const statusOf = (id: string): RoomStatusRecord | undefined => data.roomStatus.find((s) => s.id === id);
  const stateOf = (id: string): RoomStatusName => statusOf(id)?.status ?? "clean";
  const typeName = (id: string) => data.roomTypes.find((t) => t.id === id)?.name ?? "";
  const count = (state: RoomStatusName) => rooms.filter((r) => stateOf(r.id) === state).length;
  const shown = rooms.filter((r) => filter === "all" || stateOf(r.id) === filter);
  // A change that cannot be saved on the device is said so, never dropped silently.
  const mark = async (id: string, status: RoomStatusName) => {
    try { await setRoomState(id, status); } catch { toast.error("The change could not be saved on this device. Try again."); }
  };
  return (
    <section aria-label="Housekeeping">
      <PageHeader title="Room status" description="Mark each room clean, dirty or under repair. A room under repair cannot be booked for those nights." />
      <div role="group" aria-label="Show rooms" className="mb-5 flex flex-wrap gap-2">
        {FILTERS.map((f) => {
          const n = f.value === "all" ? rooms.length : count(f.value);
          return (
            <Button key={f.value} variant="secondary" type="button" aria-pressed={filter === f.value} onClick={() => setFilter(f.value)}>
              {f.label}
              <span className={cn("rounded-full px-1.5 text-xs font-semibold tabular-nums", filter === f.value ? "bg-white/20" : "bg-secondary")}>{n}</span>
            </Button>
          );
        })}
      </div>
      {shown.length === 0 ? (
        <p className="rounded-xl border border-dashed border-line p-8 text-center text-muted-foreground">No room is {filter === "repair" ? "under repair" : filter} right now.</p>
      ) : (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {shown.map((r) => {
            const s = statusOf(r.id);
            const name = stateOf(r.id);
            const look = LOOK[name];
            const Icon = look.icon;
            // While a change is still on its way to the server the badge shows a spinner and the strip pulses.
            const updating = data.waiting.has(r.id);
            return (
              <article
                key={r.id}
                aria-label={`Room ${r.number}`}
                aria-busy={updating}
                className="relative flex flex-col overflow-hidden rounded-xl border border-line bg-card shadow-sm transition-shadow hover:shadow-md"
              >
                <div aria-hidden="true" className={cn("h-1.5 w-full", look.strip, updating && "animate-pulse")} />
                <div className="flex flex-1 flex-col gap-3 p-4">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <strong className="block text-xl font-semibold leading-6">Room {r.number}</strong>
                      <span className="text-sm text-muted-foreground">{typeName(r.roomTypeId)}</span>
                    </div>
                    <span className={cn("inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-semibold ring-1 ring-inset", look.badge)}>
                      {updating ? <LoaderCircle className="size-3.5 animate-spin" aria-hidden="true" /> : <Icon className="size-3.5" aria-hidden="true" />}
                      {ROOM_STATUS_LABEL[name]}
                    </span>
                  </div>
                  {s?.status === "repair" && <p className="m-0 text-sm text-muted-foreground">From {s.repairFrom} until {s.repairTo}{s.note && ` · ${s.note}`}</p>}
                  {s && s.status !== "repair" && s.note && <p className="m-0 text-sm text-muted-foreground">{s.note}</p>}
                  {canMark && (
                    <div role="group" aria-label={`Change room ${r.number}`} className="mt-auto grid grid-cols-3 gap-1 rounded-lg bg-secondary p-1">
                      {(["clean", "dirty", "repair"] as const).map((target) => {
                        const on = name === target;
                        return (
                          <button
                            key={target}
                            type="button"
                            aria-pressed={on}
                            aria-label={`Mark room ${r.number} ${target === "repair" ? "under repair" : target}`}
                            // Repair asks for its dates first, also when the room is already under repair, to change them.
                            onClick={() => (target === "repair" ? setRepairing(r.id) : on ? undefined : void mark(r.id, target))}
                            className={cn(
                              "min-h-10 cursor-pointer rounded-md border-0 px-2 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50",
                              on ? look.active : "bg-transparent text-muted-foreground hover:bg-card hover:text-foreground",
                            )}
                          >
                            {target === "repair" ? "Repair" : target === "clean" ? "Clean" : "Dirty"}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      )}
      {/* The repair form opens over the page, so that it is seen wherever the room is in the list. */}
      <Dialog open={repairing !== null} onOpenChange={(open) => { if (!open) setRepairing(null); }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Room {data.rooms.find((r) => r.id === repairing)?.number} under repair</DialogTitle>
            <DialogDescription>The room cannot be booked for these nights. Bookings already in it are listed, not cancelled.</DialogDescription>
          </DialogHeader>
          {repairing && <RepairForm key={repairing} data={data} roomId={repairing} today={today} done={() => setRepairing(null)} />}
        </DialogContent>
      </Dialog>
    </section>
  );
}

function RepairForm({ data, roomId, today, done }: { data: Data; roomId: string; today: string; done: () => void }) {
  const number = data.rooms.find((r) => r.id === roomId)?.number;
  const [from, setFrom] = useState(today);
  const [to, setTo] = useState("");
  const [note, setNote] = useState("");
  const [error, setError] = useState("");
  const affected = to > from ? bookingsAffected(data.bookings, roomId, from, to) : [];
  async function save(event: React.FormEvent) {
    event.preventDefault();
    if (!to || to <= from) return setError("The room must be ready after the repair starts.");
    try {
      await setRoomState(roomId, "repair", { note: note.trim(), repairFrom: from, repairTo: to });
    } catch {
      return setError("The repair could not be saved on this device. Try again.");
    }
    done();
  }
  return (
    <form onSubmit={save} aria-label={`Repair of room ${number}`}>
      {error && <Notice tone="error" role="alert">{error}</Notice>}
      <Labeled as="div"><label><span>First night it cannot be booked</span><input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></label></Labeled>
      <Labeled as="div"><label><span>Expected to be ready on</span><input type="date" value={to} onChange={(e) => setTo(e.target.value)} /></label></Labeled>
      <Labeled as="div"><label><span>Note</span><input value={note} maxLength={200} onChange={(e) => setNote(e.target.value)} /></label></Labeled>
      {affected.length > 0 && (
        <Notice tone="warning" role="alert">
          <p>These bookings are in this room on those nights. They are not cancelled: move or contact these guests.</p>
          <ul>{affected.map((b) => <li key={b.id}>{b.guestName}: {b.checkIn} to {b.checkOut}</li>)}</ul>
        </Notice>
      )}
      <Button type="submit">Mark under repair</Button>{" "}
      <Button variant="secondary" type="button" onClick={done}>Cancel</Button>
    </form>
  );
}
