import type { Metadata } from "next";
import { NoAccess } from "@/components/shell";
import { scopeOf } from "@/server/auth";
import { readTogether } from "@/server/db";
import { getUsage } from "@/server/limits";
import { getSubscription } from "@/server/plans";
import { requireActor } from "@/server/request";
import { Card, PageHeader } from "@/components/ui";

export const metadata: Metadata = { title: "Plan and use" };

const of = (used: number, limit: number | null) => (limit === null ? `${used} (no limit)` : `${used} of ${limit}`);

/** Use against a limit as a bar. The words beside it say the same, so the bar is only a picture. */
function Meter({ label, used, limit }: { label: string; used: number; limit: number | null }) {
  const share = limit ? Math.min(100, Math.round((used / limit) * 100)) : 0;
  return (
    <Card as="article" className="mb-0">
      <p className="m-0 text-sm text-muted-foreground">{label}</p>
      <p className="m-0 mt-1 text-2xl font-semibold">{of(used, limit)}</p>
      {limit !== null && (
        <div aria-hidden="true" className="mt-3 h-2 overflow-hidden rounded-full bg-muted">
          <div className={share >= 90 ? "h-full bg-destructive" : "h-full bg-primary"} style={{ width: `${share}%` }} />
        </div>
      )}
    </Card>
  );
}

export default async function PlanPage() {
  const actor = await requireActor();
  if (!actor.hotel || !actor.permissions.has("report.view")) return <NoAccess />;
  const hotelId = actor.hotel.id;
  const [usage, sub] = await readTogether(scopeOf(actor), () => Promise.all([getUsage(actor), getSubscription(actor, hotelId)]));
  return (
    <>
      <PageHeader
        title="Plan and use"
        description={`Your plan is ${usage.planName}${sub?.endsOn ? `, to ${sub.endsOn}` : ""}${sub?.trialEndsOn ? `. The trial ends on ${sub.trialEndsOn}` : ""}.`}
      />
      <div className="mb-6 grid gap-3 sm:grid-cols-2">
        <Meter label="Rooms" used={usage.rooms.used} limit={usage.rooms.limit} />
        <Meter label="Managers" used={usage.staff.used} limit={usage.staff.limit} />
      </div>
      <table aria-label="Use against the plan">
        <tbody>
          <tr><th scope="row">Rooms</th><td>{of(usage.rooms.used, usage.rooms.limit)}</td></tr>
          <tr><th scope="row">Managers</th><td>{of(usage.staff.used, usage.staff.limit)}</td></tr>
          <tr><th scope="row">Report history</th><td>{usage.reportMonths === null ? "All of it" : `The last ${usage.reportMonths} months${usage.reportsFrom ? `, from ${usage.reportsFrom}` : ""}`}</td></tr>
          <tr><th scope="row">Export to Excel</th><td>{usage.csvExport ? "Included" : "Not in this plan"}</td></tr>
        </tbody>
      </table>
      <p>Moving to a smaller plan never deletes anything. It only stops you adding more than the new plan allows.</p>
    </>
  );
}
