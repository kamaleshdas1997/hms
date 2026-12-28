import type { Metadata } from "next";
import { PageHeader } from "@/components/ui";
import { NoAccess } from "@/components/shell";
import { getDefaults } from "@/server/default-permissions";
import { requireActor } from "@/server/request";
import { DefaultsForm } from "./defaults-form";

export const metadata: Metadata = { title: "Default permissions" };

export default async function DefaultPermissionsPage() {
  const actor = await requireActor();
  if (!actor.isSuperUser) return <NoAccess />;
  const defaults = await getDefaults(actor);
  return (
    <>
      <PageHeader
        title="Default permissions"
        description="This is what a new hotel starts with, and what an owner gets back with “Reset to default”. Hotels that already exist keep their own permissions."
      />
      <DefaultsForm role="owner" saved={defaults.owner} />
      <DefaultsForm role="manager" saved={defaults.manager} />
    </>
  );
}
