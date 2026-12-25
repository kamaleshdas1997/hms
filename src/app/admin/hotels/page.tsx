import type { Metadata } from "next";
import Link from "next/link";
import { NoAccess, Shell } from "@/components/shell";
import { Empty } from "@/components/state";
import { getRetentionDays } from "@/server/retention";
import { RetentionSetting } from "./retention-setting";
import { HotelActions } from "./hotel-actions";
import { ResetTwoStep } from "@/components/reset-two-step";
import { listHotels } from "@/server/hotels";
import { requireActor } from "@/server/request";
import { formatDate } from "@/shared/format";

export const metadata: Metadata = { title: "Hotels" };

export default async function HotelsPage() {
  const actor = await requireActor();
  if (!actor.isSuperUser) return <Shell actor={actor}><NoAccess /></Shell>;
  const [hotels, retentionDays] = await Promise.all([listHotels(actor), getRetentionDays(actor)]);
  return (
    <Shell actor={actor}>
      <div className="title-row">
        <h1>Hotels</h1>
        <Link href="/admin/hotels/new" className="button">Add a hotel</Link>
      </div>
      <RetentionSetting days={retentionDays} />
      {hotels.length === 0 ? (
        <Empty>No hotels yet. Add the first one to give its owner a login.</Empty>
      ) : (
        <ul className="list">
          {hotels.map((h) => (
            <li key={h.id}>
              <div>
                <strong>{h.name}</strong>
                <span>{h.owners}</span>
              </div>
              <div>
                <span>{h.plan} plan, {h.status}</span>
                <span>Added {formatDate(h.createdAt, h.timeZone)}</span>
              </div>
              <ResetTwoStep people={h.ownerList} />
              <HotelActions id={h.id} name={h.name} suspended={h.status === "suspended"} />
            </li>
          ))}
        </ul>
      )}
    </Shell>
  );
}
