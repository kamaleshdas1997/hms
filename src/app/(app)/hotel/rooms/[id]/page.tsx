import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { NoAccess } from "@/components/shell";
import { scopeOf } from "@/server/auth";
import { readTogether } from "@/server/db";
import { getProfile } from "@/server/hotel-profile";
import { requireActor } from "@/server/request";
import { listRoomTypes, listRooms } from "@/server/rooms";
import { rupees } from "@/shared/money";
import { describeDeduction, roomEconomics } from "@/shared/rooms";
import { RoomEditor } from "./room-editor";

export const metadata: Metadata = { title: "Room" };

export default async function RoomPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const actor = await requireActor();
  if (!actor.hotel || !actor.permissions.has("room.edit")) return <NoAccess />;
  const [rooms, types, profile] = await readTogether(scopeOf(actor), () => Promise.all([listRooms(actor), listRoomTypes(actor), getProfile(actor)]));
  const room = rooms.find((r) => r.id === id);
  if (!room) notFound();
  const e = roomEconomics(room, profile);
  return (
    <>
      <p><Link href="/hotel/rooms">All rooms</Link></p>
      <h1>Room {room.number}</h1>
      <h2>What this room earns per night</h2>
      <table aria-label="Price and net income">
        <tbody>
          <tr><th scope="row">Price before GST</th><td>{rupees(e.price.basePaise)}</td></tr>
          <tr><th scope="row">{profile.gstRegistered ? `GST at ${room.gstRateBp / 100}% (CGST ${rupees(e.price.cgstPaise)}, SGST ${rupees(e.price.sgstPaise)})` : "No GST (the hotel is not registered for GST)"}</th><td>{rupees(e.price.gstPaise)}</td></tr>
          <tr><th scope="row">The guest pays</th><td>{rupees(e.price.totalPaise)}</td></tr>
          {e.deductions.map((d) => {
            const source = room.deductions.find((x) => x.id === d.id)!;
            return <tr key={d.id}><th scope="row">{d.name} ({describeDeduction(source)})</th><td>− {rupees(d.paise)}</td></tr>;
          })}
          <tr><th scope="row">Net income (GST is not income)</th><td><strong>{rupees(e.netIncomePaise)}</strong></td></tr>
        </tbody>
      </table>
      <RoomEditor
        room={room}
        types={types}
        others={rooms.filter((r) => r.id !== room.id).map((r) => ({ id: r.id, number: r.number }))}
      />
    </>
  );
}
