import type { Metadata } from "next";
import { BedDouble, IndianRupee, Layers, TriangleAlert } from "lucide-react";
import { NoAccess } from "@/components/shell";
import { Empty } from "@/components/state";
import { scopeOf } from "@/server/auth";
import { readTogether } from "@/server/db";
import { getProfile } from "@/server/hotel-profile";
import { requireActor } from "@/server/request";
import { listRoomStatuses } from "@/server/room-status";
import { listRoomTypes, listRooms } from "@/server/rooms";
import { rupees } from "@/shared/money";
import { AddRoomForms } from "./add-room-forms";
import { RoomTypeForms } from "../room-types/room-type-forms";
import { RefreshRoomsButton } from "./refresh-rooms-button";
import { RoomBrowser, type RoomCard } from "./room-browser";
import { Button, FormSheet, PageHeader, StatCard, StatGrid } from "@/components/ui";

export const metadata: Metadata = { title: "Rooms" };

export default async function RoomsPage() {
  const actor = await requireActor();
  if (!actor.hotel) return <NoAccess />;
  const canEdit = actor.permissions.has("room.edit");
  // Four reads in one transaction, however many rooms there are.
  const [rooms, types, profile, statuses] = await readTogether(scopeOf(actor), () => Promise.all([listRooms(actor), listRoomTypes(actor), getProfile(actor), listRoomStatuses(actor)]));
  const statusOf = new Map(statuses.map((s) => [s.id, s]));
  const typeName = new Map(types.map((t) => [t.id, t.name]));
  const cards: RoomCard[] = rooms
    .map((r) => ({
      id: r.id, number: r.number, typeId: r.roomTypeId, typeName: typeName.get(r.roomTypeId) ?? "", pricePaise: r.pricePaise, gstRateBp: r.gstRateBp,
      hidden: r.hidden, status: statusOf.get(r.id)?.status ?? ("clean" as const), note: statusOf.get(r.id)?.note ?? "",
    }))
    .sort((a, b) => a.number.localeCompare(b.number, undefined, { numeric: true }));
  const open = types.filter((t) => !t.hidden);
  const shown = cards.filter((c) => !c.hidden);
  const average = shown.length ? Math.round(shown.reduce((sum, c) => sum + c.pricePaise, 0) / shown.length) : 0;
  const attention = shown.filter((c) => c.status !== "clean").length;
  return (
    <>
      <PageHeader
        title="Rooms"
        description={`Prices are before GST, and each room's GST rate is added on top. Check-in is at ${profile.checkInTime} and checkout at ${profile.checkOutTime} for every room.${profile.gstRegistered ? "" : " This hotel is not GST registered, so no GST is charged."}`}
        actions={canEdit && (
          <>
            <RefreshRoomsButton />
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
      <StatGrid>
        <StatCard label="Rooms" value={shown.length} icon={BedDouble} note={cards.length > shown.length ? `${cards.length - shown.length} hidden` : undefined} />
        <StatCard label="Room types" value={open.length} icon={Layers} />
        <StatCard label="Average price" value={rupees(average)} icon={IndianRupee} note="per night, before GST" />
        <StatCard label="Need attention" value={attention} icon={TriangleAlert} note="dirty or under repair" />
      </StatGrid>
      {canEdit && open.length === 0 && <Empty>Add a room type first, like Single or Suite (the Room types button). Then you can add rooms.</Empty>}
      {cards.length === 0 ? (
        open.length > 0 && <Empty>No rooms yet.{canEdit && " Use Add rooms, one at a time or many at once."}</Empty>
      ) : (
        <RoomBrowser rooms={cards} types={(open.length ? open : types).map((t) => ({ id: t.id, name: t.name }))} canEdit={canEdit} gstRegistered={profile.gstRegistered} />
      )}
    </>
  );
}
