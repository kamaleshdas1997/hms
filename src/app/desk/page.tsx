import type { Metadata } from "next";
import { requireActor } from "@/server/request";
import { SHOW_OFFLINE } from "@/shared/features";
import { Desk } from "./desk";

export const metadata: Metadata = { title: "Front desk" };

/**
 * The front desk. Its data comes from the device's own database.
 *
 * OFFLINE MODE IS OFF: the page asks who is logged in, so that the device is set up for them right here, even when the
 * desk is the first page opened. With offline mode on it holds nothing about anyone, the same for every login, so the
 * service worker can keep it on the device.
 */
export default async function DeskPage() {
  if (SHOW_OFFLINE) return <Desk />;
  const actor = await requireActor();
  return <Desk who={actor.hotel ? { userId: actor.userId, name: actor.name, hotelId: actor.hotel.id } : undefined} />;
}
