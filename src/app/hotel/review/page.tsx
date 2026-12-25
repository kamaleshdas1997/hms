import type { Metadata } from "next";
import { NoAccess, Shell } from "@/components/shell";
import { Empty } from "@/components/state";
import { listHeld } from "@/server/review";
import { requireActor } from "@/server/request";
import { formatDate } from "@/shared/format";
import { ReviewForm } from "./review-form";

export const metadata: Metadata = { title: "Held changes" };

export default async function HeldChangesPage() {
  const actor = await requireActor();
  if (!actor.hotel || (actor.hotel.role !== "owner" && !actor.isSuperUser)) {
    return <Shell actor={actor}><NoAccess /></Shell>;
  }
  const { timeZone } = actor.hotel;
  const held = (await listHeld(actor)).filter((h) => !h.review);
  return (
    <Shell actor={actor}>
      <h1>Held changes</h1>
      <p>
        These were made offline by someone who had lost access, or a permission, before the change reached the
        server. Nothing was applied. Approve a change to apply it as you, or discard it.
      </p>
      {held.length === 0 ? (
        <Empty>Nothing is waiting for your review.</Empty>
      ) : (
        <ul className="list">
          {held.map((h) => (
            <li key={h.id}>
              <div>
                <strong>
                  {h.op === "delete" ? "Remove" : "Save"} {h.table} {h.recordId.slice(0, 8)}
                </strong>
                <span>By {h.userName}, made {formatDate(h.deviceTime, timeZone)}</span>
                <span>{h.reason}</span>
                <code>{JSON.stringify(h.record)}</code>
              </div>
              <ReviewForm changeId={h.id} />
            </li>
          ))}
        </ul>
      )}
    </Shell>
  );
}
