import type { Metadata } from "next";
import { NoAccess } from "@/components/shell";
import { Empty } from "@/components/state";
import { requireActor } from "@/server/request";
import { listManagers } from "@/server/staff";
import { formatDate } from "@/shared/format";
import { ResetTwoStep } from "@/components/reset-two-step";
import { AddManagerForm, RemoveManagerForm } from "./manager-forms";
import { Button, Chip, FormSheet, PageHeader, TableScroll } from "@/components/ui";

export const metadata: Metadata = { title: "Managers" };

export default async function ManagersPage() {
  const actor = await requireActor();
  if (!actor.hotel || !actor.permissions.has("staff.manage")) {
    return <NoAccess />;
  }
  const { timeZone } = actor.hotel;
  const managers = await listManagers(actor);
  return (
    <>
      <PageHeader
        title="Managers"
        description="People who work at this hotel. What they may do is set in Manager permissions."
        actions={
          <FormSheet trigger={<Button>Add a manager</Button>} title="Add a manager" description="They get a temporary password and choose their own at first login.">
            <AddManagerForm key={actor.hotel.id} />
          </FormSheet>
        }
      />
      {managers.length === 0 ? (
        <Empty>No managers yet.</Empty>
      ) : (
        <TableScroll tabIndex={0}>
          <table aria-label="Managers">
            <thead>
              <tr><th>Name</th><th className="max-md:hidden">Email</th><th className="max-md:hidden">Added</th><th /></tr>
            </thead>
            <tbody>
              {managers.map((m) => (
                <tr key={m.id}>
                  <td>
                    <strong>{m.name}</strong>
                    <small className="block text-muted-foreground md:hidden">{m.email}</small>
                    {m.waitingForFirstLogin && <Chip tone="warning" className="md:hidden">No password chosen yet</Chip>}
                  </td>
                  <td className="max-md:hidden">{m.email}</td>
                  <td className="max-md:hidden">
                    {formatDate(m.addedAt, timeZone)}
                    {m.waitingForFirstLogin && <> <Chip tone="warning">No password chosen yet</Chip></>}
                  </td>
                  <td>
                    <div className="flex flex-wrap items-center justify-end gap-2">
                      {m.hasTwoStep && <ResetTwoStep people={[{ id: m.id, name: m.name, hasTwoStep: true }]} />}
                      {m.id !== actor.userId && <RemoveManagerForm userId={m.id} name={m.name} />}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableScroll>
      )}
    </>
  );
}
