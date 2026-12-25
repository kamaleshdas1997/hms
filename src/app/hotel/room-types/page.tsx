import type { Metadata } from "next";
import { NoAccess, Shell } from "@/components/shell";
import { Empty } from "@/components/state";
import { listRoomTypes } from "@/server/rooms";
import { requireActor } from "@/server/request";
import { RoomTypeForms } from "./room-type-forms";

export const metadata: Metadata = { title: "Room types" };

export default async function RoomTypesPage() {
  const actor = await requireActor();
  if (!actor.hotel || !actor.permissions.has("room.edit")) return <Shell actor={actor}><NoAccess /></Shell>;
  const types = await listRoomTypes(actor);
  return (
    <Shell actor={actor}>
      <h1>Room types</h1>
      <p>A type, like Single or Suite, can hold a usual price that new rooms start from. Types are hidden, never erased.</p>
      {types.length === 0 && <Empty>No room types yet. Add the first one below.</Empty>}
      <RoomTypeForms types={types} />
    </Shell>
  );
}
