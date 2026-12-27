"use client";

import { SkeletonPanel } from "@/components/skeleton";
import { useState } from "react";
import { newId } from "@/local/ids";
import { Store } from "@/local/store";
import { localDb } from "@/local/vault";
import { bookingTotals, checkOutPatch, isEarlyCheckout, todayView, totalsOf, type BookingRecord, type EarlyCharge } from "@/shared/bookings";
import { parseRupees, rupees } from "@/shared/money";
import { dayOf } from "@/shared/offline";
import { balance } from "@/shared/payments";
import { useDeskData, type Data } from "./bookings";
import { setRoomState } from "./housekeeping";

const hhmm = (now: Date, timeZone: string) =>
  new Intl.DateTimeFormat("en-GB", { timeZone, hour: "2-digit", minute: "2-digit", hour12: false }).format(now);

/** Arrivals, departures and guests staying today, with check-in and checkout. Works from the device's own copy. */
export function DeskToday() {
  const data = useDeskData();
  if (!data || !data.hotel) return <SkeletonPanel />;
  return <TodayBody data={data} />;
}

function TodayBody({ data }: { data: Data }) {
  const tz = data.hotel!.timeZone;
  const today = dayOf(new Date(), tz);
  const view = todayView(data.bookings, today);
  const [leaving, setLeaving] = useState<string | null>(null);
  const canEdit = data.permissions.includes("booking.edit");
  const rooms = new Map(data.rooms.map((r) => [r.id, r.number]));
  const roomsOf = (b: BookingRecord) => [...new Set(b.nights.map((n) => rooms.get(n.roomId) ?? "?"))].join(", ");

  async function checkIn(b: BookingRecord) {
    await new Store(localDb()).save("bookings", { ...b, status: "checked_in", checkedInAt: new Date().toISOString() } as never);
  }
  const stateOfRoom = (b: BookingRecord) => data.roomStatus.find((s) => s.id === b.nights[0]?.roomId)?.status;
  const room = (b: BookingRecord) => data.roomStatus.find((s) => s.id === b.nights[0]?.roomId)?.status;
  const dueOf = (b: BookingRecord) => balance(totalsOf(b).totalPaise, data.payments.filter((p) => p.bookingId === b.id)).duePaise;
  const chip = (text: string, tone: "info" | "warning" = "info") => <span className={`chip ${tone}`}>{text}</span>;
  const line = (b: BookingRecord, status: React.ReactNode) => (
    <div className="today-line">
      <div>
        <strong>{b.guestName}</strong>
        <span>Room {roomsOf(b)} · {b.nights.length} {b.nights.length === 1 ? "night" : "nights"}</span>
      </div>
      <div className="today-chips">
        {status}
        {data.waiting.has(b.id) && chip("Not confirmed yet", "warning")}
      </div>
      {b.status === "booked" && stateOfRoom(b) === "dirty" && <span className="notice warning" role="alert">Warning: this room is dirty and has not been cleaned yet.</span>}
      {b.status === "booked" && stateOfRoom(b) === "repair" && <span className="notice warning" role="alert">Warning: this room is marked under repair.</span>}
    </div>
  );
  const arrivalState = (b: BookingRecord) => (room(b) === "dirty" ? chip("Dirty", "warning") : room(b) === "repair" ? chip("Under repair", "warning") : chip("Clean"));
  const dueChip = (b: BookingRecord) => (dueOf(b) > 0 ? chip(`Due ${rupees(dueOf(b))}`, "warning") : chip("Paid"));

  return (
    <section aria-label="Today">
      <div className="title-row">
        <div>
          <h2>Today</h2>
          <p className="today-date">{new Intl.DateTimeFormat("en-GB", { timeZone: tz, weekday: "long", day: "numeric", month: "short", year: "numeric" }).format(new Date())}</p>
        </div>
        {canEdit && <button type="button" onClick={() => { window.location.hash = "booking/new"; }}>New booking</button>}
      </div>
      <div className="today-grid">
        <section className="card today-col" aria-label="Arriving">
          <h3>Arriving ({view.arrivals.length})</h3>
          {view.arrivals.length === 0 ? <p>Nobody is due to arrive.</p> : (
            <ul className="list">
              {view.arrivals.map((b) => (
                <li key={b.id}>{line(b, arrivalState(b))}{canEdit && <button type="button" aria-label={`Check in ${b.guestName}`} onClick={() => void checkIn(b)}>Check in</button>}</li>
              ))}
            </ul>
          )}
        </section>
        <section className="card today-col" aria-label="Leaving">
          <h3>Leaving ({view.departures.length})</h3>
          {view.departures.length === 0 ? <p>Nobody is due to leave.</p> : (
            <ul className="list">
              {view.departures.map((b) => (
                <li key={b.id}>{line(b, dueChip(b))}{canEdit && <button type="button" aria-label={`Check out ${b.guestName}`} onClick={() => setLeaving(b.id)}>Check out</button>}</li>
              ))}
            </ul>
          )}
        </section>
        <section className="card today-col" aria-label="Staying">
          <h3>Staying ({view.staying.length})</h3>
          {view.staying.length === 0 ? <p>Nobody else is staying.</p> : (
            <ul className="list">
              {view.staying.map((b) => (
                <li key={b.id}>{line(b, <span className="chip checked-in">Checked in</span>)}{canEdit && <button type="button" className="secondary" aria-label={`Check out ${b.guestName} early`} onClick={() => setLeaving(b.id)}>Check out early</button>}</li>
              ))}
            </ul>
          )}
        </section>
      </div>
      {leaving && <CheckOut key={leaving} data={data} booking={data.bookings.find((b) => b.id === leaving)!} today={today} done={() => setLeaving(null)} />}
    </section>
  );
}

function CheckOut({ data, booking, today, done }: { data: Data; booking: BookingRecord; today: string; done: () => void }) {
  const tz = data.hotel!.timeZone;
  const early = isEarlyCheckout(booking, today);
  const [mode, setMode] = useState<EarlyCharge>("nights-stayed");
  const [late, setLate] = useState("");
  const [sure, setSure] = useState(false);
  const [error, setError] = useState("");

  // After the checkout time on the day of leaving, a late checkout charge can be added.
  const limit = data.rooms.find((r) => r.id === booking.nights[booking.nights.length - 1]?.roomId)?.checkOutTime ?? data.profile?.checkOutTime ?? "11:00";
  const isLate = today >= booking.checkOut && hhmm(new Date(), tz) > limit;
  const roomId = booking.nights[booking.nights.length - 1]!.roomId;
  const nextGuest = data.bookings.some((o) => o.id !== booking.id && o.status !== "cancelled" && o.status !== "no_show" && o.nights.some((n) => n.roomId === roomId && n.date === today));

  const patch = checkOutPatch(booking, today, new Date().toISOString(), mode);
  const lateAmount = late.trim() === "" ? 0 : parseRupees(late);
  const lastNight = booking.nights[booking.nights.length - 1]!;
  const charges = [
    ...(patch.charges ?? []),
    ...(lateAmount ? [{ id: newId(), name: "Late checkout", pricePaise: lateAmount, pricesIncludeGst: lastNight.pricesIncludeGst, gstRegistered: lastNight.gstRegistered, gstRateBp: lastNight.gstRateBp }] : []),
  ];
  const total = bookingTotals(patch.nights, charges).totalPaise;
  const bal = balance(total, data.payments.filter((p) => p.bookingId === booking.id));

  async function confirm() {
    if (lateAmount === null) return setError("Enter the late checkout charge as rupees, or leave it empty.");
    if (bal.duePaise > 0 && !sure) return setError(`${rupees(bal.duePaise)} is still due. Tick the box to check out anyway.`);
    await new Store(localDb()).save("bookings", { ...booking, ...patch, charges } as never);
    // The room needs cleaning now, unless it is under repair.
    if (data.permissions.includes("room.status") && data.roomStatus.find((s) => s.id === roomId)?.status !== "repair") await setRoomState(roomId, "dirty", { note: "Guest checked out" });
    done();
  }

  return (
    <section className="card" aria-label={`Check out ${booking.guestName}`}>
      <h3>Check out {booking.guestName}</h3>
      {error && <p className="notice error" role="alert">{error}</p>}
      {early && (
        <fieldset className="plain">
          <legend>This is an early checkout. The unused nights are given up so the room is free again. How is the guest charged?</legend>
          <label className="switch"><span>Only the nights stayed</span><input type="radio" name="early" checked={mode === "nights-stayed"} onChange={() => setMode("nights-stayed")} /></label>
          <label className="switch"><span>All the booked nights</span><input type="radio" name="early" checked={mode === "all-nights"} onChange={() => setMode("all-nights")} /></label>
        </fieldset>
      )}
      {isLate && (
        <div className="field">
          {nextGuest && <p className="notice warning" role="alert">This room is booked for a guest arriving today.</p>}
          <label><span>Late checkout charge (₹), if any</span><input value={late} inputMode="decimal" onChange={(e) => setLate(e.target.value)} /></label>
        </div>
      )}
      <table aria-label="Bill so far">
        <tbody>
          <tr><th scope="row">Total</th><td>{rupees(total)}</td></tr>
          <tr><th scope="row">Paid</th><td>{rupees(bal.netPaidPaise)}</td></tr>
          <tr><th scope="row">{bal.duePaise < 0 ? "Paid in advance" : "Still due"}</th><td><strong>{rupees(Math.abs(bal.duePaise))}</strong></td></tr>
        </tbody>
      </table>
      {bal.duePaise > 0 && <label className="switch"><span>Check out although money is still due</span><input type="checkbox" checked={sure} onChange={(e) => setSure(e.target.checked)} /></label>}
      <button type="button" onClick={() => void confirm()}>Confirm checkout</button>{" "}
      <button type="button" className="secondary" onClick={done}>Not now</button>
    </section>
  );
}
