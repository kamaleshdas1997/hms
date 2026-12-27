import type { Metadata } from "next";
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
      <h1>Add a hotel</h1>
      <OnboardForm {...await getOnboardingChoices(actor)} />
    </>
  );
}
