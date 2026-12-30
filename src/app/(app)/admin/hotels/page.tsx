import type { Metadata } from "next";
import { NoAccess } from "@/components/shell";
import { Empty } from "@/components/state";
import { scopeOf } from "@/server/auth";
import { readTogether } from "@/server/db";
import { getRetentionDays } from "@/server/retention";
import { RetentionSetting } from "./retention-setting";
import { HotelActions } from "./hotel-actions";
import { ResetTwoStep } from "@/components/reset-two-step";
import { listHotels } from "@/server/hotels";
import { requireActor } from "@/server/request";
import { formatDate } from "@/shared/format";
import { Button, Chip, FormSheet, LinkButton, PageHeader, TableScroll } from "@/components/ui";

export const metadata: Metadata = { title: "Hotels" };

export default async function HotelsPage() {
  const actor = await requireActor();
  if (!actor.isSuperUser) return <NoAccess />;
  const [hotels, retentionDays] = await readTogether(scopeOf(actor), () => Promise.all([listHotels(actor), getRetentionDays(actor)]));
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
              <tr><th>Hotel</th><th className="max-md:hidden">Owner</th><th className="max-md:hidden">Plan</th><th>Status</th><th className="max-md:hidden">Added</th><th /></tr>
            </thead>
            <tbody>
              {hotels.map((h) => (
                <tr key={h.id}>
                  <td>
                    <strong>{h.name}</strong>
                    <small className="block text-muted-foreground md:hidden">{h.owners} · {h.plan}</small>
                  </td>
                  <td className="max-md:hidden">{h.owners}</td>
                  <td className="max-md:hidden">{h.plan}</td>
                  <td><Chip tone={h.status === "suspended" ? "danger" : "good"}>{h.status === "suspended" ? "Suspended" : "Active"}</Chip></td>
                  <td className="max-md:hidden">{formatDate(h.createdAt, h.timeZone)}</td>
                  <td>
                    <FormSheet trigger={<Button variant="secondary" aria-label={`Manage ${h.name}`}>Manage</Button>} title={h.name} description="Suspend, open for support, or reset an owner's two-step login.">
                      <HotelActions id={h.id} name={h.name} suspended={h.status === "suspended"} />
                      <ResetTwoStep people={h.ownerList} />
                    </FormSheet>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableScroll>
      )}
      <RetentionSetting days={retentionDays} />
    </>
  );
}
