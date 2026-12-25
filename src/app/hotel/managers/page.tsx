import type { Metadata } from "next";
import { NoAccess, Shell } from "@/components/shell";
import { Empty } from "@/components/state";
import { requireActor } from "@/server/request";
import { listManagers } from "@/server/staff";
import { formatDate } from "@/shared/format";
import { ResetTwoStep } from "@/components/reset-two-step";
import { AddManagerForm, RemoveManagerForm } from "./manager-forms";

export const metadata: Metadata = { title: "Managers" };

export default async function ManagersPage() {
  const actor = await requireActor();
  if (!actor.hotel || !actor.permissions.has("staff.manage")) {
    return <Shell actor={actor}><NoAccess /></Shell>;
  }
  const { timeZone } = actor.hotel;
  const managers = await listManagers(actor);
  return (
    <Shell actor={actor}>
      <h1>Managers</h1>
      {managers.length === 0 ? (
        <Empty>No managers yet.</Empty>
      ) : (
        <ul className="list">
          {managers.map((m) => (
            <li key={m.id}>
              <div>
                <strong>{m.name}</strong>
                <span>{m.email}</span>
                <span>
                  Added {formatDate(m.addedAt, timeZone)}
                  {m.waitingForFirstLogin && ", has not chosen a password yet"}
                </span>
              </div>
              {m.hasTwoStep && <ResetTwoStep people={[{ id: m.id, name: m.name, hasTwoStep: true }]} />}
              {m.id !== actor.userId && <RemoveManagerForm userId={m.id} name={m.name} />}
            </li>
          ))}
        </ul>
      )}
      <h2>Add a manager</h2>
      <AddManagerForm key={actor.hotel.id} />
    </Shell>
  );
}
