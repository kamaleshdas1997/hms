import type { Metadata } from "next";
import { NoAccess, Shell } from "@/components/shell";
import { getUsage } from "@/server/limits";
import { getSubscription } from "@/server/plans";
import { requireActor } from "@/server/request";

export const metadata: Metadata = { title: "Plan and use" };

const of = (used: number, limit: number | null) => (limit === null ? `${used} (no limit)` : `${used} of ${limit}`);

export default async function PlanPage() {
  const actor = await requireActor();
  if (!actor.hotel || !actor.permissions.has("report.view")) return <Shell actor={actor}><NoAccess /></Shell>;
  const [usage, sub] = await Promise.all([getUsage(actor), getSubscription(actor, actor.hotel.id)]);
  return (
    <Shell actor={actor}>
      <h1>Plan and use</h1>
      <p>Your plan is <strong>{usage.planName}</strong>{sub?.endsOn ? `, to ${sub.endsOn}` : ""}{sub?.trialEndsOn ? `. The trial ends on ${sub.trialEndsOn}` : ""}.</p>
      <table aria-label="Use against the plan">
        <tbody>
          <tr><th scope="row">Rooms</th><td>{of(usage.rooms.used, usage.rooms.limit)}</td></tr>
          <tr><th scope="row">Managers</th><td>{of(usage.staff.used, usage.staff.limit)}</td></tr>
          <tr><th scope="row">Report history</th><td>{usage.reportMonths === null ? "All of it" : `The last ${usage.reportMonths} months${usage.reportsFrom ? `, from ${usage.reportsFrom}` : ""}`}</td></tr>
          <tr><th scope="row">Export to CSV</th><td>{usage.csvExport ? "Included" : "Not in this plan"}</td></tr>
        </tbody>
      </table>
      <p>Moving to a smaller plan never deletes anything. It only stops you adding more than the new plan allows.</p>
    </Shell>
  );
}
