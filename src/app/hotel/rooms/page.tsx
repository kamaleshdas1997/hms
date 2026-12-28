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
import { Button, Chip, FormSheet, PageHeader, TableScroll } from "@/components/ui";

export const metadata: Metadata = { title: "Rooms" };

export default async function RoomsPage() {
  const actor = await requireActor();
  if (!actor.hotel) return <NoAccess />;
  const canEdit = actor.permissions.has("room.edit");
  const [rooms, types, profile] = await Promise.all([listRooms(actor), listRoomTypes(actor), getProfile(actor)]);
  const typeName = (id: string) => types.find((t) => t.id === id)?.name ?? "";
  const open = types.filter((t) => !t.hidden);
  return (
    <>
      <PageHeader
        title="Rooms"
        description={`Prices are before GST. The GST rate of each room is added on top.${profile.gstRegistered ? "" : " This hotel is not GST registered, so no GST is charged."}`}
        actions={canEdit && (
          <>
            <FormSheet trigger={<Button variant="secondary">Room types</Button>} title="Room types" description="A type can hold a usual price that new rooms start from. Types are hidden, never erased.">
              <RoomTypeForms types={types} />
            </FormSheet>
            {open.length > 0 && (
              <FormSheet trigger={<Button>Add rooms</Button>} title="Add rooms">
                <AddRoomForms types={open} existing={rooms.map((r) => r.number)} />
              </FormSheet>
            )}
          </>
        )}
      />
      {canEdit && open.length === 0 && <Empty>Add a room type first, like Single or Suite (the Room types button). Then you can add rooms.</Empty>}
      {rooms.length === 0 ? (
        open.length > 0 && <Empty>No rooms yet.{canEdit && " Use Add rooms, one at a time or many at once."}</Empty>
      ) : (
        <TableScroll tabIndex={0}>
          <table aria-label="Rooms">
            <thead>
              <tr><th>Room</th><th>Type</th><th>Price per night</th><th>GST</th><th /></tr>
            </thead>
            <tbody>
              {rooms.map((r) => (
                <tr key={r.id}>
                  <td><strong>{r.number}</strong> {r.hidden && <Chip tone="neutral">Hidden</Chip>}</td>
                  <td>{typeName(r.roomTypeId)}</td>
                  <td>{rupees(r.pricePaise)}</td>
                  <td>{r.gstRateBp / 100}%</td>
                  <td>{canEdit && <Link href={`/hotel/rooms/${r.id}`} aria-label={`Open room ${r.number}`}>Open</Link>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableScroll>
      )}
    </>
  );
}
