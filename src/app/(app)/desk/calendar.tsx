"use client";

import { SkeletonPanel } from "@/components/skeleton";
import { useMemo, useState } from "react";
import { useLive } from "@/local/use-live";
import { localDb } from "@/local/vault";
import { addDays, buildCalendar, STATE_LABEL, type BookingRecord } from "@/shared/bookings";
import { repairBlocks, type RoomStatusRecord } from "@/shared/room-status";
import { dayOf, type Snapshot } from "@/shared/offline";
import { rupees } from "@/shared/money";
import type { RoomRecord, RoomTypeRecord } from "@/shared/rooms";
import { Button, PageHeader } from "@/components/ui";
import { SHOW_OFFLINE } from "@/shared/features";

const SHORT = (day: string) => new Date(`${day}T00:00:00Z`).toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "UTC" });
const WEEKDAY = (day: string) => new Date(`${day}T00:00:00Z`).toLocaleDateString("en-IN", { weekday: "short", timeZone: "UTC" });

/** Rooms down the side, dates across. Reads only the device's copy, so it works offline. */
export function DeskCalendar({ go }: { go: (hash: string) => void }) {
  const data = useLive(async () => {
    const db = localDb();
    const [rooms, types, bookings, hotel, syncedAt, statuses] = await Promise.all([
      db.rooms.toArray() as unknown as Promise<RoomRecord[]>,
      db.roomTypes.toArray() as unknown as Promise<RoomTypeRecord[]>,
      db.bookings.toArray() as unknown as Promise<BookingRecord[]>,
      db.meta.get("hotel").then((m) => m?.value as Snapshot["hotel"] | undefined),
      db.meta.get("syncedAt").then((m) => m?.value as string | undefined),
      db.roomStatus.toArray() as unknown as Promise<RoomStatusRecord[]>,
    ]);
    return { rooms, types, bookings, hotel, syncedAt, blocks: repairBlocks(statuses) };
  });
  const [offset, setOffset] = useState(0);
  const [days, setDays] = useState(14);
  const [typeId, setTypeId] = useState("");

  const today = data?.hotel ? dayOf(new Date(), data.hotel.timeZone) : "";
  const from = today ? addDays(today, offset) : "";
  const shown = useMemo(() => {
    if (!data) return [];
    const rooms = data.rooms
      .filter((r) => !r.hidden && (!typeId || r.roomTypeId === typeId))
      .sort((a, b) => a.number.localeCompare(b.number, undefined, { numeric: true }));
    return buildCalendar(rooms, data.bookings, data.blocks, from, days, data.hotel?.timeZone);
  }, [data, from, days, typeId]);

  if (!data || !data.hotel) return <SkeletonPanel kind="calendar" label="Opening the calendar…" />;
  const dates = Array.from({ length: days }, (_, i) => addDays(from, i));
  return (
    <section aria-label="Calendar">
      <PageHeader title="Calendar" description={`${SHOW_OFFLINE ? `${data.syncedAt ? `Last synced ${new Date(data.syncedAt).toLocaleString()}.` : "Not synced yet."} ` : ""}Tap any free night (+) to book. A guest who already left keeps their place on the day, and the room can still be booked.`} />
      <div className="cal-controls">
        <Button variant="secondary" type="button" onClick={() => setOffset(offset - days)}>Earlier</Button>
        <Button variant="secondary" type="button" onClick={() => setOffset(0)}>Today</Button>
        <Button variant="secondary" type="button" onClick={() => setOffset(offset + days)}>Later</Button>
        <label>
          <span>Days shown </span>
          <select value={days} onChange={(e) => setDays(Number(e.target.value))}>
            {[7, 14, 30].map((n) => <option key={n} value={n}>{n} days</option>)}
          </select>
        </label>
        <label>
          <span>Room type </span>
          <select value={typeId} onChange={(e) => setTypeId(e.target.value)}>
            <option value="">All room types</option>
            {data.types.filter((t) => !t.hidden).map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
          </select>
        </label>
      </div>
      <p className="cal-legend" aria-label="Colours">
        <strong>Status:</strong>
        {(["free", "booked", "checked_in", "checked_out", "repair"] as const).map((s) => (
          <span key={s} className="legend-item"><span className={`swatch ${s}`} aria-hidden="true" />{STATE_LABEL[s]}</span>
        ))}
      </p>
      {shown.length === 0 ? (
        <p>No rooms to show.</p>
      ) : (
        <div className="cal-scroll" tabIndex={0} role="region" aria-label="Calendar grid">
          <table className="cal">
            <thead>
              <tr>
                <th scope="col" className="cal-room">Room</th>
                {dates.map((d) => (
                  <th key={d} scope="col" className={d === today ? "cal-today" : undefined}>{WEEKDAY(d)}<br />{SHORT(d)}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {shown.map(({ room, segments }) => (
                <tr key={room.id}>
                  <th scope="row" className="cal-room">Room {room.number}<small>{[data.types.find((t) => t.id === room.roomTypeId)?.name, rupees(room.pricePaise)].filter(Boolean).join(" · ")}</small></th>
                  {segments.map((s) =>
                    s.state === "free" ? (
                      // An empty run is one cell per night, so the person chooses a night.
                      Array.from({ length: s.length }, (_, k) => {
                        const date = dates[s.start + k]!;
                        // A day that has passed is history: it cannot be booked.
                        return (
                          <td key={date} className={`cal-cell free${date < today ? " past" : ""}`}>
                            {date >= today && <button type="button" aria-label={`Book room ${room.number} on ${SHORT(date)}`} onClick={() => go(`booking/new/${room.id}/${date}`)}>+</button>}
                          </td>
                        );
                      })
                    ) : (
                      <td key={s.start} colSpan={s.length} className={`cal-cell ${s.state}`}>
                        {s.bookingId ? (
                          <button type="button" aria-label={`${s.label} ${STATE_LABEL[s.state]}, room ${room.number}`} onClick={() => go(`booking/edit/${s.bookingId}`)}>
                            {s.label}<small> {STATE_LABEL[s.state]}</small>
                          </button>
                        ) : (
                          <span>{STATE_LABEL[s.state]}</span>
                        )}
                        {s.released && dates[s.start]! >= today && (
                          <button type="button" className="cal-add" aria-label={`Book room ${room.number} on ${SHORT(dates[s.start]!)} again`} onClick={() => go(`booking/new/${room.id}/${dates[s.start]}`)}>+</button>
                        )}
                      </td>
                    ),
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
