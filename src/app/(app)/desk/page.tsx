import type { Metadata } from "next";
import { requireActor } from "@/server/request";
import { Desk } from "./desk";

export const metadata: Metadata = { title: "Front desk" };

/**
 * The front desk. Its data comes from the device's own database. The page asks who is logged in, so that the device is set
 * up for them right here, even when the desk is the first page opened.
 */
export default async function DeskPage() {
  const actor = await requireActor();
  return <Desk who={actor.hotel ? { userId: actor.userId, name: actor.name, hotelId: actor.hotel.id } : undefined} />;
}
