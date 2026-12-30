import type { Metadata } from "next";
import { PageHeader } from "@/components/ui";
import { NoAccess } from "@/components/shell";
import { getAppSettings } from "@/server/app-settings";
import { requireActor } from "@/server/request";
import { AppForm } from "./app-form";

export const metadata: Metadata = { title: "App details" };

export default async function AppDetailsPage() {
  const actor = await requireActor();
  if (!actor.isSuperUser) return <NoAccess />;
  return (
    <>
      <PageHeader title="App details" description="The name of the app is shown at the top of the menu for everyone. The other details are the company's own." />
      <AppForm settings={await getAppSettings(actor)} />
    </>
  );
}
