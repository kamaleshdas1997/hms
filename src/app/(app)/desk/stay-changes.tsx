"use client";

import { useState } from "react";
import { Store } from "@/local/store";
import { localDb } from "@/local/vault";
import { addDays, bookingTotals, cancelPatch, extendStay, noShowAllowed, freeRooms, moveRoom, nightsBetween, type BookingRecord } from "@/shared/bookings";
import { parseRupees, rupees } from "@/shared/money";
import { repairBlocks } from "@/shared/room-status";
import type { Data } from "./bookings";
import { setRoomState } from "./housekeeping";
import { Actions, Button, Card, Labeled, Notice, ConfirmDialog } from "@/components/ui";

/** Extend a stay, or move it to another room from a night on. The server checks the rooms again when it syncs. */
export function StayChanges({ booking, data }: { booking: BookingRecord; data: Data }) {
  const profile = data.profile ?? { gstRegistered: false, pricesIncludeGst: false };
  const settings = { gstRegistered: profile.gstRegistered, pricesIncludeGst: profile.pricesIncludeGst };
  const lastRoom = booking.nights[booking.nights.length - 1]!.roomId;
  const [until, setUntil] = useState(addDays(booking.checkOut, 1));
  const [extraPrice, setExtraPrice] = useState("");
  const [from, setFrom] = useState(booking.nights[0]!.date);
  const [toRoom, setToRoom] = useState("");
  const [movePrice, setMovePrice] = useState("");
  const [message, setMessage] = useState("");
  if (booking.status !== "booked" && booking.status !== "checked_in") return null;

  const number = (id: string) => data.rooms.find((r) => r.id === id)?.number ?? "?";
  const pricing = (roomId: string, price: string) => {
    const room = data.rooms.find((r) => r.id === roomId);
    const charged = price.trim() === "" ? undefined : parseRupees(price);
    return room && charged !== null ? { room, settings, chargedPaise: charged } : null;
  };

  // Extending: the room of the last night, or another room that is free for the added nights.
  const added = until > booking.checkOut ? nightsBetween(booking.checkOut, until) : [];
  const stillFree = added.length ? freeRooms(data.rooms, data.bookings, booking.checkOut, until, booking.id, repairBlocks(data.roomStatus), data.hotel?.timeZone) : [];
  const sameRoomFree = stillFree.some((r) => r.id === lastRoom);

  // What the extension would add, shown before anything is saved.
  const extendCtx = added.length ? pricing(sameRoomFree ? lastRoom : stillFree[0]?.id ?? lastRoom, extraPrice) : null;
  const extendPreview = extendCtx ? bookingTotals(extendStay(booking, until, extendCtx).nights, booking.charges).totalPaise - bookingTotals(booking.nights, booking.charges).totalPaise : null;

  async function extend(roomId: string) {
    const ctx = pricing(roomId, extraPrice);
    if (!ctx) return setMessage("Enter the price as rupees, like 1500.");
    if (!added.length) return setMessage("Choose a checkout after the current one.");
    const next = extendStay(booking, until, ctx);
    await new Store(localDb()).save("bookings", { ...booking, ...next } as never);
    setMessage(`Extended to ${until}. The new total is ${rupees(bookingTotals(next.nights, booking.charges).totalPaise)}.`);
  }

  // Changing the room: free on every night from the chosen one.
  const remaining = booking.nights.filter((n) => n.date >= from);
  const freeToMove = remaining.length ? freeRooms(data.rooms, data.bookings, from, booking.checkOut, booking.id, repairBlocks(data.roomStatus), data.hotel?.timeZone).filter((r) => r.id !== booking.nights.find((n) => n.date === from)?.roomId) : [];

  const moveCtx = toRoom ? pricing(toRoom, movePrice) : null;
  const movePreview = moveCtx ? bookingTotals(moveRoom(booking, from, moveCtx).nights, booking.charges).totalPaise : null;

  async function change() {
    const ctx = pricing(toRoom, movePrice);
    if (!ctx) return setMessage("Choose a room and enter the price as rupees, or leave it empty.");
    const next = moveRoom(booking, from, ctx);
    const oldRoom = booking.nights.find((n) => n.date === from)?.roomId;
    await new Store(localDb()).save("bookings", { ...booking, ...next } as never);
    // The guest has been in the old room, so it now needs cleaning.
    if (oldRoom && booking.status === "checked_in" && data.permissions.includes("room.status")) await setRoomState(oldRoom, "dirty", { note: "Guest moved to another room" });
    setMessage(`Moved to room ${number(toRoom)} from ${from}. The new total is ${rupees(bookingTotals(next.nights, booking.charges).totalPaise)}.`);
  }

  return (
    <Card as="section" aria-label="Extend or change room">
      <h3>Extend the stay or change the room</h3>
      {message && <Notice role="status">{message}</Notice>}
      <Labeled as="div"><label><span>New checkout date</span><input type="date" value={until} min={addDays(booking.checkOut, 1)} onChange={(e) => setUntil(e.target.value)} /></label></Labeled>
      <Labeled as="div"><label><span>Price per added night (₹), empty for the room&apos;s current price</span><input value={extraPrice} inputMode="decimal" onChange={(e) => setExtraPrice(e.target.value)} /></label></Labeled>
      {extendPreview !== null && <Notice>{added.length} added {added.length === 1 ? "night adds" : "nights add"} {rupees(extendPreview)} with GST. The new total is {rupees(bookingTotals(booking.nights, booking.charges).totalPaise + extendPreview)}.</Notice>}
      {added.length > 0 && !sameRoomFree && (
        <Notice tone="warning" role="alert">Room {number(lastRoom)} is taken on some of the added nights.{stillFree.length ? " These rooms are free:" : " No room is free for all of them."}</Notice>
      )}
      {sameRoomFree && <Button type="button" onClick={() => void extend(lastRoom)}>Extend in room {number(lastRoom)}</Button>}
      {added.length > 0 && !sameRoomFree && stillFree.map((r) => (
        <Button variant="secondary" key={r.id} type="button" onClick={() => void extend(r.id)}>Extend in room {r.number}</Button>
      ))}

      <h4>Change the room</h4>
      <Labeled as="div">
        <label><span>From night</span>
          <select value={from} onChange={(e) => setFrom(e.target.value)}>{booking.nights.map((n) => <option key={n.date} value={n.date}>{n.date}</option>)}</select>
        </label>
      </Labeled>
      <Labeled as="div">
        <label><span>New room (free for the rest of the stay)</span>
          <select value={toRoom} onChange={(e) => setToRoom(e.target.value)}>
            <option value="">Choose a room</option>
            {freeToMove.map((r) => <option key={r.id} value={r.id}>Room {r.number}</option>)}
          </select>
        </label>
      </Labeled>
      <Labeled as="div"><label><span>Price per night in the new room (₹), empty for its current price</span><input value={movePrice} inputMode="decimal" onChange={(e) => setMovePrice(e.target.value)} /></label></Labeled>
      {movePreview !== null && <Notice>After the move the total is {rupees(movePreview)}, instead of {rupees(bookingTotals(booking.nights, booking.charges).totalPaise)}.</Notice>}
      <Button type="button" disabled={!toRoom} onClick={() => void change()}>Change room</Button>
    </Card>
  );
}

/** Cancel a booking, or mark a no-show once the check-in date has passed. Both free the room at once. */
export function CancelPanel({ booking, data, today }: { booking: BookingRecord; data: Data; today: string }) {
  const [reason, setReason] = useState("");
  const [keep, setKeep] = useState("");
  const [message, setMessage] = useState("");
  if (booking.status !== "booked" || !data.permissions.includes("booking.cancel")) return null;
  const canNoShow = noShowAllowed(booking.checkIn, today);

  async function apply(status: "cancelled" | "no_show") {
    const kept = keep.trim() === "" ? 0 : parseRupees(keep);
    if (kept === null) return setMessage("Enter the amount to keep as rupees, or leave it empty.");
    if (!reason.trim()) return setMessage("Give a reason.");
    await new Store(localDb()).save("bookings", { ...booking, ...cancelPatch(booking, status, reason, kept) } as never);
    setMessage(status === "cancelled" ? "Booking cancelled. The room is free. Refund the rest of the money below if needed." : "Marked as a no-show. The room is free.");
  }

  return (
    <Card as="section" aria-label="Cancel booking">
      <h3>Cancel the booking</h3>
      {message && <Notice role="status">{message}</Notice>}
      <Labeled as="div"><label><span>Reason</span><input value={reason} maxLength={200} onChange={(e) => setReason(e.target.value)} /></label></Labeled>
      <Labeled as="div"><label><span>Keep part of the money as a charge (₹), if any</span><input value={keep} inputMode="decimal" onChange={(e) => setKeep(e.target.value)} /></label></Labeled>
      <Actions>
        <ConfirmDialog
          danger
          trigger={<Button variant="danger" type="button">Cancel booking</Button>}
          title="Cancel this booking?"
          description="The room becomes free at once. The booking stays in the records as cancelled."
          confirmLabel="Yes, cancel it"
          onConfirm={() => void apply("cancelled")}
        />
      {canNoShow && <Button variant="secondary" type="button" onClick={() => void apply("no_show")}>Mark as no-show</Button>}</Actions>
    </Card>
  );
}
