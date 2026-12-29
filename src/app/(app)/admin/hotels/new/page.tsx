import type { Metadata } from "next";
import { PageHeader } from "@/components/ui";
import { NoAccess } from "@/components/shell";
import { getOnboardingChoices } from "@/server/hotels";
import { requireActor } from "@/server/request";
import { OnboardForm } from "./onboard-form";

export const metadata: Metadata = { title: "Add a hotel" };

export default async function NewHotelPage() {
  const actor = await requireActor();
  if (!actor.isSuperUser) return <NoAccess />;
  return (
    <>
      <PageHeader title="Add a hotel" description="Create the hotel and its owner login. The owner gets a temporary password to change at first login." />
      <OnboardForm {...await getOnboardingChoices(actor)} />
    </>
  );
}
