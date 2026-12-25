import type { Metadata } from "next";
import { NoAccess, Shell } from "@/components/shell";
import { Empty } from "@/components/state";
import { listDevices } from "@/server/devices";
import { requireActor } from "@/server/request";
import { formatDate } from "@/shared/format";
import { RemoveDeviceForm } from "./device-forms";

export const metadata: Metadata = { title: "Devices" };

export default async function DevicesPage() {
  const actor = await requireActor();
  if (!actor.hotel) return <Shell actor={actor}><NoAccess /></Shell>;
  const { timeZone } = actor.hotel;
  const isOwner = actor.hotel.role === "owner" || actor.isSuperUser;
  const devices = await listDevices(actor);
  return (
    <Shell actor={actor}>
      <h1>Devices</h1>
      <p>
        {isOwner
          ? "These phones and computers may work offline for this hotel. Remove one that is lost or no longer used: it stops syncing, and clears its data the next time it connects."
          : "These are the devices you use for this hotel."}
      </p>
      {devices.length === 0 ? (
        <Empty>No devices yet. A device is added the first time someone logs in on it.</Empty>
      ) : (
        <ul className="list">
          {devices.map((d) => (
            <li key={d.id}>
              <div>
                <strong>{d.name}</strong>
                <span>{d.mine ? "You" : d.userName}</span>
                <span>
                  Added {formatDate(d.registeredAt, timeZone)}, last seen {formatDate(d.lastSeenAt, timeZone)}
                  {d.removedAt && `, removed ${formatDate(d.removedAt, timeZone)}`}
                </span>
              </div>
              {isOwner && !d.removedAt && <RemoveDeviceForm deviceId={d.id} name={d.name} />}
            </li>
          ))}
        </ul>
      )}
    </Shell>
  );
}
