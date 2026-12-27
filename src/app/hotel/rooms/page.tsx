import type { Metadata } from "next";
import Link from "next/link";
import { NoAccess, Shell } from "@/components/shell";
import { Empty } from "@/components/state";
import { getProfile } from "@/server/hotel-profile";
import { requireActor } from "@/server/request";
import { listRoomTypes, listRooms } from "@/server/rooms";
import { rupees } from "@/shared/money";
import { AddRoomForms } from "./add-room-forms";

export const metadata: Metadata = { title: "Rooms" };

export default async function RoomsPage() {
  const actor = await requireActor();
  if (!actor.hotel) return <Shell actor={actor}><NoAccess /></Shell>;
  const canEdit = actor.permissions.has("room.edit");
  const [rooms, types, profile] = await Promise.all([listRooms(actor), listRoomTypes(actor), getProfile(actor)]);
  const typeName = (id: string) => types.find((t) => t.id === id)?.name ?? "";
  return (
    <Shell actor={actor}>
      <h1>Rooms</h1>
      <p>
        Prices are {profile.pricesIncludeGst ? "including GST" : "before GST (GST is added)"}.
        {canEdit && " Change this in Hotel details."}
      </p>
      {rooms.length === 0 ? (
        <Empty>No rooms yet.{canEdit && " Add one below, or many at once."}</Empty>
      ) : (
        <ul className="list">
          {rooms.map((r) => (
              <li key={r.id}>
                <div>
                  <strong>Room {r.number}{r.hidden && " (hidden)"}</strong>
                  <span>{typeName(r.roomTypeId)}</span>
                  <span>
                    {rupees(r.pricePaise)} per night {profile.pricesIncludeGst ? "incl. GST" : "before GST"}, GST{" "}
                    {r.gstRateBp / 100}%
                  </span>
                </div>
                {canEdit && <Link href={`/hotel/rooms/${r.id}`}>Open room {r.number}</Link>}
              </li>
          ))}
        </ul>
      )}
      {canEdit && (
        <AddRoomForms
          types={types.filter((t) => !t.hidden)}
          pricesIncludeGst={profile.pricesIncludeGst}
          existing={rooms.map((r) => r.number)}
        />
      )}
    </Shell>
  );
}
