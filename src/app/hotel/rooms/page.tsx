import type { Metadata } from "next";
import Link from "next/link";
import { NoAccess } from "@/components/shell";
import { Empty } from "@/components/state";
import { getProfile } from "@/server/hotel-profile";
import { requireActor } from "@/server/request";
import { listRoomTypes, listRooms } from "@/server/rooms";
import { rupees } from "@/shared/money";
import { AddRoomForms } from "./add-room-forms";
import { RoomTypeForms } from "../room-types/room-type-forms";
import { List } from "@/components/ui";

export const metadata: Metadata = { title: "Rooms" };

export default async function RoomsPage() {
  const actor = await requireActor();
  if (!actor.hotel) return <NoAccess />;
  const canEdit = actor.permissions.has("room.edit");
  const [rooms, types, profile] = await Promise.all([listRooms(actor), listRoomTypes(actor), getProfile(actor)]);
  const typeName = (id: string) => types.find((t) => t.id === id)?.name ?? "";
  return (
    <>
      <h1>Rooms</h1>
      <p>Prices are before GST. The GST rate of each room is added on top.</p>
      {rooms.length === 0 ? (
        <Empty>No rooms yet.{canEdit && " Add one below, or many at once."}</Empty>
      ) : (
        <List>
          {rooms.map((r) => (
              <li key={r.id}>
                <div>
                  <strong>Room {r.number}{r.hidden && " (hidden)"}</strong>
                  <span>{typeName(r.roomTypeId)}</span>
                  <span>
                    {rupees(r.pricePaise)} per night + {r.gstRateBp / 100}% GST
                  </span>
                </div>
                {canEdit && <Link href={`/hotel/rooms/${r.id}`}>Open room {r.number}</Link>}
              </li>
          ))}
        </List>
      )}
      {canEdit && (
        <>
          {types.some((t) => !t.hidden) ? (
            <AddRoomForms types={types.filter((t) => !t.hidden)} existing={rooms.map((r) => r.number)} />
          ) : (
            <p>Add a room type first, like Single or Suite. Then you can add rooms.</p>
          )}
          <details open={!types.some((t) => !t.hidden)}>
            <summary><h2 style={{ display: "inline" }}>Room types</h2></summary>
            <p>A type can hold a usual price that new rooms start from. Types are hidden, never erased.</p>
            <RoomTypeForms types={types} />
          </details>
        </>
      )}
    </>
  );
}
