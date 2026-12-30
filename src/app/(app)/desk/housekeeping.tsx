"use client";

import { SkeletonPanel } from "@/components/skeleton";
import { useMemo, useState } from "react";
import { Store } from "@/local/store";
import { localDb } from "@/local/vault";
import { dayOf } from "@/shared/offline";
import { bookingsAffected, ROOM_STATUS_LABEL, type RoomStatusName, type RoomStatusRecord } from "@/shared/room-status";
import { useDeskData, type Data } from "./bookings";
import { toast } from "sonner";
import { BedDouble, CircleAlert, LoaderCircle, Search, Sparkles, Wrench, type LucideIcon } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/shadcn/dialog";
import { Button, Chip, Labeled, Notice, PageHeader, StatCard, StatGrid, type ChipTone } from "@/components/ui";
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

/** How each state is told apart: the same chip colours as the Rooms page (clean good, dirty warning, under repair danger). */
const LOOK: Record<RoomStatusName, { icon: LucideIcon; tone: ChipTone }> = {
  clean: { icon: Sparkles, tone: "good" },
  dirty: { icon: CircleAlert, tone: "warning" },
  repair: { icon: Wrench, tone: "danger" },
};

function Body({ data }: { data: Data }) {
  const canMark = data.permissions.includes("room.status");
  const today = dayOf(new Date(), data.hotel!.timeZone);
  const [repairing, setRepairing] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [type, setType] = useState("all");
  const [state, setState] = useState("all");
  const rooms = [...data.rooms].filter((r) => !r.hidden).sort((a, b) => a.number.localeCompare(b.number, undefined, { numeric: true }));
  const statusOf = (id: string): RoomStatusRecord | undefined => data.roomStatus.find((s) => s.id === id);
  const stateOf = (id: string): RoomStatusName => statusOf(id)?.status ?? "clean";
  const typeName = (id: string) => data.roomTypes.find((t) => t.id === id)?.name ?? "";
  const count = (name: RoomStatusName) => rooms.filter((r) => stateOf(r.id) === name).length;
  const shown = useMemo(() => {
    const q = query.trim().toUpperCase();
    return rooms.filter((r) =>
      (!q || r.number.toUpperCase().includes(q) || typeName(r.roomTypeId).toUpperCase().includes(q))
      && (type === "all" || r.roomTypeId === type) && (state === "all" || stateOf(r.id) === state));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rooms, query, type, state, data.roomStatus]);
  // A change that cannot be saved on the device is said so, never dropped silently.
  const mark = async (id: string, status: RoomStatusName) => {
    try { await setRoomState(id, status); } catch { toast.error("The change could not be saved on this device. Try again."); }
  };
  return (
    <section aria-label="Housekeeping">
      <PageHeader title="Room status" description="Mark each room clean, dirty or under repair. A room under repair cannot be booked for those nights." />
      <StatGrid>
        <StatCard label="Rooms" value={rooms.length} icon={BedDouble} />
        <StatCard label="Clean" value={count("clean")} icon={Sparkles} />
        <StatCard label="Dirty" value={count("dirty")} icon={CircleAlert} />
        <StatCard label="Under repair" value={count("repair")} icon={Wrench} />
      </StatGrid>
      <div className="mb-4 flex flex-wrap items-end gap-3">
        <Labeled as="div" className="relative mb-0 min-w-52 flex-1">
          <label>
            <span>Find a room</span>
            <Search className="pointer-events-none absolute bottom-3 left-3 size-4 text-muted-foreground" aria-hidden="true" />
            <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Room number or type" className="pl-9" />
          </label>
        </Labeled>
        <Labeled as="div" className="mb-0 w-40">
          <label>
            <span>Type</span>
            <select value={type} onChange={(e) => setType(e.target.value)}>
              <option value="all">All types</option>
              {data.roomTypes.filter((t) => !t.hidden).map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
            </select>
          </label>
        </Labeled>
        <Labeled as="div" className="mb-0 w-40">
          <label>
            <span>State</span>
            <select value={state} onChange={(e) => setState(e.target.value)}>
              <option value="all">Any state</option>
              <option value="clean">Clean</option>
              <option value="dirty">Dirty</option>
              <option value="repair">Under repair</option>
            </select>
          </label>
        </Labeled>
      </div>
      <p role="status" className="mb-3 text-sm text-muted-foreground">{shown.length} {shown.length === 1 ? "room" : "rooms"}</p>
      {shown.length === 0 ? (
        <p className="rounded-xl border border-dashed border-line p-8 text-center text-muted-foreground">No room matches. Change the search or the filters.</p>
      ) : (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {shown.map((r) => {
            const s = statusOf(r.id);
            const name = stateOf(r.id);
            const { icon: Icon, tone } = LOOK[name];
            // While a change is still on its way to the server the chip shows a spinner.
            const updating = data.waiting.has(r.id);
            return (
              <article
                key={r.id}
                aria-label={`Room ${r.number}`}
                aria-busy={updating}
                className="flex flex-col gap-3 rounded-xl border border-line bg-card p-5 shadow-sm transition-shadow hover:shadow-md"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-3">
                    <span aria-hidden="true" className="grid size-10 place-items-center rounded-lg bg-secondary"><BedDouble className="size-5" /></span>
                    <div>
                      <strong className="block text-lg leading-6">Room {r.number}</strong>
                      <span className="text-sm text-muted-foreground">{typeName(r.roomTypeId)}</span>
                    </div>
                  </div>
                  <Chip tone={tone} className="inline-flex items-center gap-1.5">
                    {updating ? <LoaderCircle className="size-3.5 animate-spin" aria-hidden="true" /> : <Icon className="size-3.5" aria-hidden="true" />}
                    {ROOM_STATUS_LABEL[name]}
                  </Chip>
                </div>
                {s?.status === "repair" && (
                  <dl className="m-0 grid grid-cols-2 gap-2 border-t border-line pt-3 text-sm">
                    <div><dt className="text-xs text-muted-foreground">Not bookable from</dt><dd className="m-0 font-semibold">{s.repairFrom}</dd></div>
                    <div><dt className="text-xs text-muted-foreground">Ready on</dt><dd className="m-0 font-semibold">{s.repairTo}</dd></div>
                  </dl>
                )}
                {s?.note && <p className="m-0 text-sm text-muted-foreground">{s.note}</p>}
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
                            on ? "bg-background text-foreground shadow-sm" : "bg-transparent text-muted-foreground hover:text-foreground",
                          )}
                        >
                          {target === "repair" ? "Repair" : target === "clean" ? "Clean" : "Dirty"}
                        </button>
                      );
                    })}
                  </div>
                )}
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
