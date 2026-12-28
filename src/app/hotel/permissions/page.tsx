import type { Metadata } from "next";
import { PageHeader } from "@/components/ui";
import { NoAccess } from "@/components/shell";
import { getManagerPermissions } from "@/server/manager-permissions";
import { requireActor } from "@/server/request";
import { canEditManagerPermissions } from "@/shared/permissions";
import { PermissionsForm } from "./permissions-form";

export const metadata: Metadata = { title: "Manager permissions" };

export default async function PermissionsPage() {
  const actor = await requireActor();
  if (!actor.hotel || !canEditManagerPermissions(actor.hotel.role)) {
    return <NoAccess />;
  }
  const saved = await getManagerPermissions(actor);
  return (
    <>
      <PageHeader
        title="Manager permissions"
        description={`These apply to every manager of ${actor.hotel.name}, from their next action. Only owners can see reports.`}
      />
      <PermissionsForm key={actor.hotel.id} saved={saved} />
    </>
  );
}
