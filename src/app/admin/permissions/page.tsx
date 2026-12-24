import type { Metadata } from "next";
import { NoAccess, Shell } from "@/components/shell";
import { getDefaults } from "@/server/default-permissions";
import { requireActor } from "@/server/request";
import { DefaultsForm } from "./defaults-form";

export const metadata: Metadata = { title: "Default permissions" };

export default async function DefaultPermissionsPage() {
  const actor = await requireActor();
  if (!actor.isSuperUser) return <Shell actor={actor}><NoAccess /></Shell>;
  const defaults = await getDefaults(actor);
  return (
    <Shell actor={actor}>
      <h1>Default permissions</h1>
      <p>
        This is what a new hotel starts with, and what an owner gets back with “Reset to default”.
        Hotels that already exist keep their own permissions.
      </p>
      <DefaultsForm role="owner" saved={defaults.owner} />
      <DefaultsForm role="manager" saved={defaults.manager} />
    </Shell>
  );
}
