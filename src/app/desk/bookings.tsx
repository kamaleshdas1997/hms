"use client";

import { useMemo, useState } from "react";
import { useLive } from "@/local/use-live";
import { localDb } from "@/local/vault";
import { Store } from "@/local/store";
import {
  addDays, bookingTotals, buildNights, buildNightsFor, checkShape, freeRooms, nightsBetween,
  reshapeNights, searchBookings, singleRoomId, type BookingRecord,
} from "@/shared/bookings";
import { newId } from "@/local/ids";
import { parseRupees, rupees, type GstBracket } from "@/shared/money";
import { dayOf, type Snapshot } from "@/shared/offline";
import type { HotelProfile } from "@/shared/hotel-profile";
import type { RoomRecord } from "@/shared/rooms";

const formatDay = (day: string) => new Date(`${day}T00:00:00Z`).toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "UTC" });
const STATUS: Record<string, string> = { booked: "Booked", checked_in: "Checked in", checked_out: "Checked out", cancelled: "Cancelled", no_show: "No-show" };

/** What the booking screens read, all from the device's own copy. */
function useDeskData() {
  return useLive(async () => {
    const db = localDb();
    const [rooms, bookings, brackets, settings, permissions, hotel, waiting] = await Promise.all([
      db.rooms.toArray() as unknown as Promise<(RoomRecord & { hotelId: string })[]>,
      db.bookings.toArray() as unknown as Promise<BookingRecord[]>,
      db.gstBrackets.toArray() as unknown as Promise<GstBracket[]>,
      db.meta.get("settings").then((m) => (m?.value ?? []) as Snapshot["settings"]),
      db.meta.get("permissions").then((m) => (m?.value ?? []) as string[]),
      db.meta.get("hotel").then((m) => m?.value as Snapshot["hotel"] | undefined),
      db.outbox.toArray().then((all) => new Set(all.map((o) => o.recordId))),
    ]);
    const profile = settings.find((s) => s.key === "profile")?.value as HotelProfile | undefined;
    return { rooms, bookings, brackets, profile, permissions, hotel, waiting };
  });
}

export function DeskBookings({ view, go }: { view: string; go: (hash: string) => void }) {
  const data = useDeskData();
  if (!data || !data.hotel) return <p>Opening…</p>;
  const canEdit = data.permissions.includes("booking.edit");
  const today = dayOf(new Date(), data.hotel.timeZone);
  if (view === "new" || view.startsWith("new/") || view.startsWith("edit/")) {
    const existing = view.startsWith("edit/") ? data.bookings.find((b) => b.id === view.slice(5)) : undefined;
    if (!canEdit) return <p className="notice" role="alert">You do not have permission to create or change bookings.</p>;
    if (view.startsWith("edit/") && !existing) return <p>That booking is not on this device.</p>;
    // From the calendar: new/<room id>/<date> fills in the room and the first night.
    const [, pickedRoom, pickedDay] = view.startsWith("new/") ? view.split("/") : [];
    return <BookingForm key={existing?.id ?? view} data={data} today={today} existing={existing} start={{ roomId: pickedRoom, day: pickedDay }} done={() => go(pickedRoom ? "calendar" : "bookings")} />;
  }
  return <BookingList data={data} canEdit={canEdit} go={go} />;
}

type Data = NonNullable<ReturnType<typeof useDeskData>>;

function BookingList({ data, canEdit, go }: { data: Data; canEdit: boolean; go: (hash: string) => void }) {
  const [query, setQuery] = useState("");
  const numbers = useMemo(() => new Map(data.rooms.map((r) => [r.id, r.number])), [data.rooms]);
  const found = searchBookings(
    [...data.bookings].sort((a, b) => b.checkIn.localeCompare(a.checkIn)), numbers, query,
  );
  return (
    <section aria-label="Bookings">
      <h2>Bookings</h2>
      {canEdit && <p><button type="button" onClick={() => go("booking/new")}>New booking</button></p>}
      <div className="field">
        <label>
          <span>Find by guest name, phone or room number</span>
          <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} />
        </label>
      </div>
      {found.length === 0 ? (
        <p>{data.bookings.length ? "No booking matches." : "No bookings on this device yet."}</p>
      ) : (
        <ul className="list">
          {found.map((b) => {
            const roomNumbers = [...new Set(b.nights.map((n) => numbers.get(n.roomId) ?? "?"))].join(", ");
            return (
              <li key={b.id}>
                <div>
                  <strong>{b.guestName}</strong>
                  <span>Room {roomNumbers} · {formatDay(b.checkIn)} to {formatDay(b.checkOut)} · {b.nights.length} {b.nights.length === 1 ? "night" : "nights"}</span>
                  <span>{STATUS[b.status]} · {rupees(bookingTotals(b.nights).totalPaise)}{data.waiting.has(b.id) && " · Not confirmed yet"}</span>
                </div>
                {canEdit && <button type="button" className="secondary" onClick={() => go(`booking/edit/${b.id}`)}>Open {b.guestName}</button>}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

function BookingForm({ data, today, existing, start, done }: { data: Data; today: string; existing?: BookingRecord; start?: { roomId?: string; day?: string }; done: () => void }) {
  const profile = data.profile ?? { gstRegistered: false, pricesIncludeGst: false };
  const settings = { gstRegistered: profile.gstRegistered, pricesIncludeGst: profile.pricesIncludeGst };
  const startRoom = existing ? singleRoomId(existing.nights) : null;
  const [name, setName] = useState(existing?.guestName ?? "");
  const [phone, setPhone] = useState(existing?.guestPhone ?? "");
  const [address, setAddress] = useState(existing?.guestAddress ?? "");
  const [checkIn, setCheckIn] = useState(existing?.checkIn ?? start?.day ?? today);
  const [checkOut, setCheckOut] = useState(existing?.checkOut ?? addDays(start?.day ?? today, 1));
  const [roomId, setRoomId] = useState(startRoom ?? start?.roomId ?? "");
  const [price, setPrice] = useState(existing ? String(existing.nights[0]!.pricePaise / 100) : "");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  const moved = existing !== undefined && startRoom === null; // the stay already moves between rooms
  const free = useMemo(
    () => freeRooms(data.rooms, data.bookings, checkIn, checkOut, existing?.id)
      .sort((a, b) => a.number.localeCompare(b.number, undefined, { numeric: true })),
    [data.rooms, data.bookings, checkIn, checkOut, existing?.id],
  );
  const room = data.rooms.find((r) => r.id === roomId);
  const roomChosen = free.find((r) => r.id === roomId);
  const bracket = room && data.brackets.find((b) => b.id === room.gstBracketId);
  const charged = price.trim() === "" ? (room?.pricePaise ?? 0) : parseRupees(price);
  const validDates = nightsBetween(checkIn, checkOut).length > 0 && checkOut > checkIn;

  // The nights as they would be saved. Nights already agreed keep their price when only dates change.
  const nights = useMemo(() => {
    if (!validDates) return null;
    if (existing && moved) {
      // New nights of a stay that moves between rooms are priced and roomed like its nearest night.
      const first = existing.nights[0]!;
      const last = existing.nights[existing.nights.length - 1]!;
      return reshapeNights(existing.nights, checkIn, checkOut, (dates) => dates.map((date) => ({ ...(date < existing.checkIn ? first : last), date })));
    }
    if (!room || !bracket || charged === null) return null;
    const build = (dates: string[]) => buildNightsFor({ room, bracket, settings, dates, chargedPaise: charged });
    if (!existing) return buildNights({ room, bracket, settings, checkIn, checkOut, chargedPaise: charged });
    const repriced = roomId !== startRoom || charged !== existing.nights[0]!.pricePaise;
    return reshapeNights(existing.nights, checkIn, checkOut, build, !repriced);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [validDates, room, bracket, charged, checkIn, checkOut, roomId, existing, moved, profile.gstRegistered, profile.pricesIncludeGst]);
  const totals = nights ? bookingTotals(nights) : null;

  async function save(event: React.FormEvent) {
    event.preventDefault();
    setError("");
    if (!name.trim()) return setError("Enter the guest's name.");
    if (!phone.trim()) return setError("Enter the guest's phone number.");
    if (!validDates) return setError("Checkout must be after check-in.");
    if (!moved && !roomChosen) return setError("Choose a room that is free on those dates.");
    if (charged === null) return setError("Enter the price as rupees, like 1500 or 1500.50.");
    if (!nights) return setError("Choose a room.");
    if (moved && !freeRoomsForMoved(nights)) return setError("A room of this stay is not free on the new dates.");
    const record = {
      id: existing?.id ?? newId(), status: existing?.status ?? "booked", guestName: name.trim(), guestPhone: phone.trim(),
      guestAddress: address.trim(), checkIn, checkOut, nights,
    };
    const problem = checkShape(record);
    if (problem) return setError(problem);
    setSaving(true);
    try {
      await new Store(localDb()).save("bookings", record as never);
      done();
    } catch {
      setError("This could not be saved on the device. Try again.");
      setSaving(false);
    }
  }
  // A stay that moves rooms keeps each night's room, so every night must still be free.
  function freeRoomsForMoved(list: NonNullable<typeof nights>) {
    return list.every((n) => freeRooms(data.rooms.filter((r) => r.id === n.roomId), data.bookings, n.date, addDays(n.date, 1), existing?.id).length === 1);
  }

  return (
    <form onSubmit={save} aria-label={existing ? "Edit booking" : "New booking"}>
      <h2>{existing ? `Booking of ${existing.guestName}` : "New booking"}</h2>
      {error && <p className="notice error" role="alert">{error}</p>}
      <div className="field"><label><span>Guest name</span><input value={name} onChange={(e) => setName(e.target.value)} maxLength={120} /></label></div>
      <div className="field"><label><span>Phone</span><input value={phone} onChange={(e) => setPhone(e.target.value)} inputMode="tel" maxLength={30} /></label></div>
      <div className="field"><label><span>Address</span><input value={address} onChange={(e) => setAddress(e.target.value)} maxLength={300} /></label></div>
      <div className="field"><label><span>Check-in date</span><input type="date" value={checkIn} onChange={(e) => setCheckIn(e.target.value)} /></label></div>
      <div className="field"><label><span>Checkout date</span><input type="date" value={checkOut} min={addDays(checkIn || today, 1)} onChange={(e) => setCheckOut(e.target.value)} /></label></div>
      {moved ? (
        <p>This stay moves between rooms. Its rooms stay as they are; the dates and details can change.</p>
      ) : (
        <div className="field">
          <label>
            <span>Room (only rooms free on these dates)</span>
            <select value={roomId} onChange={(e) => { setRoomId(e.target.value); setPrice(""); }}>
              <option value="">Choose a room</option>
              {free.map((r) => <option key={r.id} value={r.id}>Room {r.number}</option>)}
            </select>
          </label>
          {free.length === 0 && validDates && <small>No room is free on these dates.</small>}
        </div>
      )}
      {room && !moved && (
        <div className="field">
          <label>
            <span>Price per night (₹) {profile.pricesIncludeGst ? "including GST" : "before GST"}</span>
            <input value={price} inputMode="decimal" placeholder={String(room.pricePaise / 100)} onChange={(e) => setPrice(e.target.value)} />
          </label>
          <small>Listed price: {rupees(room.pricePaise)} per night. Leave empty to charge the listed price.</small>
        </div>
      )}
      {nights && totals && (
        <table aria-label="Total">
          <tbody>
            <tr><th scope="row">Room price ({nights!.length} {nights!.length === 1 ? "night" : "nights"}, before GST)</th><td>{rupees(totals.basePaise)}</td></tr>
            <tr><th scope="row">GST</th><td>{rupees(totals.gstPaise)}</td></tr>
            <tr><th scope="row">Amount to pay</th><td><strong>{rupees(totals.totalPaise)}</strong></td></tr>
          </tbody>
        </table>
      )}
      {existing && data.waiting.has(existing.id) && <p>This booking is not confirmed yet. It is waiting to reach the server.</p>}
      <button type="submit" disabled={saving}>{existing ? "Save changes" : "Save booking"}</button>{" "}
      <button type="button" className="secondary" onClick={done}>Cancel</button>
    </form>
  );
}

