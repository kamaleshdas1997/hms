import type { Metadata } from "next";
import Link from "next/link";
import { NoAccess, Shell } from "@/components/shell";
import { Empty } from "@/components/state";
import { listBrackets } from "@/server/gst";
import { getProfile } from "@/server/hotel-profile";
import { requireActor } from "@/server/request";
import { listRoomTypes, listRooms } from "@/server/rooms";
import { rateOn, rupees } from "@/shared/money";
import { dayOf } from "@/shared/offline";
import { AddRoomForms } from "./add-room-forms";

export const metadata: Metadata = { title: "Rooms" };

export default async function RoomsPage() {
  const actor = await requireActor();
  if (!actor.hotel) return <Shell actor={actor}><NoAccess /></Shell>;
  const canEdit = actor.permissions.has("room.edit");
  const [rooms, types, gst, profile] = await Promise.all([listRooms(actor), listRoomTypes(actor), listBrackets(actor), getProfile(actor)]);
  const today = dayOf(new Date(), actor.hotel.timeZone);
  const typeName = (id: string) => types.find((t) => t.id === id)?.name ?? "";
  const bracket = (id: string) => gst.brackets.find((b) => b.id === id);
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
          {rooms.map((r) => {
            const b = bracket(r.gstBracketId);
            return (
              <li key={r.id}>
                <div>
                  <strong>Room {r.number}{r.hidden && " (hidden)"}</strong>
                  <span>{typeName(r.roomTypeId)}</span>
                  <span>
                    {rupees(r.pricePaise)} per night {profile.pricesIncludeGst ? "incl. GST" : "before GST"}, GST{" "}
                    {b ? `${rateOn(b, today) / 100}%` : ""}
                  </span>
                </div>
                {canEdit && <Link href={`/hotel/rooms/${r.id}`}>Open room {r.number}</Link>}
              </li>
            );
          })}
        </ul>
      )}
      {canEdit && (
        <AddRoomForms
          types={types.filter((t) => !t.hidden)}
          brackets={gst.brackets.filter((b) => !b.retired).map((b) => ({ id: b.id, name: b.name }))}
          rule={gst.rule}
          pricesIncludeGst={profile.pricesIncludeGst}
          existing={rooms.map((r) => r.number)}
        />
      )}
    </Shell>
  );
}
