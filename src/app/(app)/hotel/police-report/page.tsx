import type { Metadata } from "next";
import { NoAccess } from "@/components/shell";
import { PageHeader } from "@/components/ui";
import { requireActor } from "@/server/request";
import { dayOf } from "@/shared/offline";
import { PoliceReportPanel } from "./police-report-panel";

export const metadata: Metadata = { title: "Police report" };

export default async function PoliceReportPage() {
  const actor = await requireActor();
  if (!actor.hotel || !actor.permissions.has("guest.view_id")) return <NoAccess />;
  return (
    <>
      <PageHeader
        title="Police report"
        description="One row for each booking that was stayed in during a month: room, dates, the main guest's details and ID, the ID photos and the signature. Made when you ask, never kept."
      />
      <PoliceReportPanel today={dayOf(new Date(), actor.hotel.timeZone)} />
    </>
  );
}
