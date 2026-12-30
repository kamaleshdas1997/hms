"use client";

import { SkeletonPanel } from "@/components/skeleton";
import { useState } from "react";
import { Store } from "@/local/store";
import { localDb } from "@/local/vault";
import { dayOf } from "@/shared/offline";
import { bookingsAffected, ROOM_STATUS_LABEL, type RoomStatusName, type RoomStatusRecord } from "@/shared/room-status";
import { useDeskData, type Data } from "./bookings";
import { Check } from "lucide-react";
import { toast } from "sonner";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/shadcn/dialog";
import { Actions, Button, Chip, Labeled, Notice, PageHeader } from "@/components/ui";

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

function Body({ data }: { data: Data }) {
  const canMark = data.permissions.includes("room.status");
  const today = dayOf(new Date(), data.hotel!.timeZone);
  const [repairing, setRepairing] = useState<string | null>(null);
  const rooms = [...data.rooms].filter((r) => !r.hidden).sort((a, b) => a.number.localeCompare(b.number, undefined, { numeric: true }));
  // A change that cannot be saved on the device is said so, never dropped silently.
  const mark = async (id: string, status: RoomStatusName) => {
    try { await setRoomState(id, status); } catch { toast.error("The change could not be saved on this device. Try again."); }
  };
  const statusOf = (id: string): RoomStatusRecord | undefined => data.roomStatus.find((s) => s.id === id);
  return (
    <section aria-label="Housekeeping">
      <PageHeader title="Room status" description="Tap a button to change a room. A room under repair cannot be booked for those nights." />
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {rooms.map((r) => {
          const s = statusOf(r.id);
          const name = s?.status ?? "clean";
          return (
            <article key={r.id} aria-label={`Room ${r.number}`} className="flex flex-col gap-3 rounded-xl border border-line bg-card p-5 shadow-sm">
              <div className="flex items-start justify-between gap-2">
                <strong className="text-lg">Room {r.number}</strong>
                <Chip tone={name === "clean" ? "good" : name === "dirty" ? "warning" : "danger"}>{ROOM_STATUS_LABEL[name]}</Chip>
              </div>
              {s?.status === "repair" && <p className="m-0 text-sm text-muted-foreground">From {s.repairFrom} until {s.repairTo}{s.note && ` · ${s.note}`}</p>}
              {s && s.status !== "repair" && s.note && <p className="m-0 text-sm text-muted-foreground">{s.note}</p>}
              {/* Whether the change has reached the server: a change waits on this device until it has. */}
              {s && (data.waiting.has(r.id)
                ? <p role="status" className="m-0 text-xs text-muted-foreground">Not on the server yet. It is sent as soon as there is a connection.</p>
                : <p className="m-0 flex items-center gap-1 text-xs text-muted-foreground"><Check className="size-3" aria-hidden="true" />Saved on the server</p>)}
              {canMark && (
                <Actions className="mt-auto">
                  {name !== "clean" && <Button variant="secondary" type="button" onClick={() => void mark(r.id, "clean")}>Mark room {r.number} clean</Button>}
                  {name !== "dirty" && <Button variant="secondary" type="button" onClick={() => void mark(r.id, "dirty")}>Mark room {r.number} dirty</Button>}
                  <Button variant="ghost" type="button" onClick={() => setRepairing(r.id)}>Mark room {r.number} under repair</Button>
                </Actions>
              )}
            </article>
          );
        })}
      </div>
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
