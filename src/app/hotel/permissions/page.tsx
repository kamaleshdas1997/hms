import type { Metadata } from "next";
import { NoAccess, Shell } from "@/components/shell";
import { getManagerPermissions } from "@/server/manager-permissions";
import { requireActor } from "@/server/request";
import { canEditManagerPermissions } from "@/shared/permissions";
import { PermissionsForm } from "./permissions-form";

export const metadata: Metadata = { title: "Manager permissions" };

export default async function PermissionsPage() {
  const actor = await requireActor();
  if (!actor.hotel || !canEditManagerPermissions(actor.hotel.role)) {
    return <Shell actor={actor}><NoAccess /></Shell>;
  }
  const saved = await getManagerPermissions(actor);
  return (
    <Shell actor={actor}>
      <h1>Manager permissions</h1>
      <p>
        These apply to every manager of {actor.hotel.name}, from their next action. Only owners can
        see reports.
      </p>
      <PermissionsForm key={actor.hotel.id} saved={saved} />
    </Shell>
  );
}
