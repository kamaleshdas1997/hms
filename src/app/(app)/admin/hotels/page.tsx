import type { Metadata } from "next";
import { NoAccess } from "@/components/shell";
import { Empty } from "@/components/state";
import { scopeOf } from "@/server/auth";
import { readTogether } from "@/server/db";
import { getRetentionDays } from "@/server/retention";
import { RetentionSetting } from "./retention-setting";
import { StorageSetting } from "./storage-setting";
import { googleConfig } from "@/server/google-drive";
import { listStorage } from "@/server/hotel-storage";
import { HotelManager } from "./hotel-manager";
import { listHotelDetails, listHotels } from "@/server/hotels";
import { listPlanOverview, listPlans } from "@/server/plans";
import { dayOf } from "@/shared/offline";
import { requireActor } from "@/server/request";
import { formatDate } from "@/shared/format";
import { Button, Chip, FormSheet, LinkButton, PageHeader, TableScroll } from "@/components/ui";

export const metadata: Metadata = { title: "Hotels" };

export default async function HotelsPage() {
  const actor = await requireActor();
  if (!actor.isSuperUser) return <NoAccess />;
  // Everything the page needs, in one transaction: the hotels, their plans and details, and the retention setting.
  const { hotels, retentionDays, plans, overview, details } = await readTogether(scopeOf(actor), async () => {
    const hotels = await listHotels(actor);
    const ids = hotels.map((h) => h.id);
    const [retentionDays, plans, overview, details] = await Promise.all([getRetentionDays(actor), listPlans(actor), listPlanOverview(actor, ids), listHotelDetails(actor, ids)]);
    return { hotels, retentionDays, plans, overview, details };
  });
  const storage = await listStorage(actor, hotels.map((h) => h.id));
  return (
    <>
      <PageHeader
        title="Hotels"
        description="Every hotel on the app, with its owner and plan."
        actions={<LinkButton href="/admin/hotels/new">Add a hotel</LinkButton>}
      />
      {hotels.length === 0 ? (
        <Empty>No hotels yet. Add the first one to give its owner a login.</Empty>
      ) : (
        <TableScroll tabIndex={0}>
          <table aria-label="Hotels">
            <thead>
              <tr><th>Hotel</th><th className="max-md:hidden">Schema</th><th className="max-md:hidden">Owner</th><th className="max-md:hidden">Plan</th><th>Status</th><th className="max-md:hidden">Added</th><th /></tr>
            </thead>
            <tbody>
              {hotels.map((h) => (
                <tr key={h.id}>
                  <td>
                    <strong>{h.name}</strong>
                    <small className="block text-muted-foreground md:hidden">{h.owners} · {h.plan}</small>
                  </td>
                  <td className="max-md:hidden"><code>{h.schemaName}</code></td>
                  <td className="max-md:hidden">{h.owners}</td>
                  <td className="max-md:hidden">
                    {h.plan}
                    {overview.get(h.id)?.subscription?.endsOn && <small className="block text-muted-foreground">to {overview.get(h.id)!.subscription!.endsOn}</small>}
                  </td>
                  <td><Chip tone={h.status === "suspended" ? "danger" : h.status === "provisioning" ? "warning" : "good"}>{h.status === "suspended" ? "Suspended" : h.status === "provisioning" ? "Not set up" : "Active"}</Chip></td>
                  <td className="max-md:hidden">{formatDate(h.createdAt, h.timeZone)}</td>
                  <td>
                    <FormSheet wide trigger={<Button variant="secondary" aria-label={`Manage ${h.name}`}>Manage</Button>} title={h.name} description="Change its plan and details, suspend it, or open it for support.">
                      <HotelManager
                        hotel={{ id: h.id, name: h.name, suspended: h.status === "suspended", provisioning: h.status === "provisioning", schemaName: h.schemaName, owners: h.owners, ownerList: h.ownerList }}
                        details={details.get(h.id)!}
                        subscription={overview.get(h.id)?.subscription ?? null}
                        history={overview.get(h.id)?.history ?? []}
                        plans={plans}
                        today={dayOf(new Date(), h.timeZone)}
                      />
                    </FormSheet>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableScroll>
      )}
      <RetentionSetting days={retentionDays} />
      {hotels.length > 0 && <StorageSetting googleReady={googleConfig() !== null} rows={hotels.map((h) => ({ hotelId: h.id, name: h.name, storage: storage.get(h.id)! }))} />}
    </>
  );
}
