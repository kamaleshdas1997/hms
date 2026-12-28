import type { Metadata } from "next";
import { PageHeader } from "@/components/ui";
import { NoAccess } from "@/components/shell";
import { getProfile } from "@/server/hotel-profile";
import { requireActor } from "@/server/request";
import { ProfileForm } from "./profile-form";

export const metadata: Metadata = { title: "Hotel details" };

export default async function HotelSettingsPage() {
  const actor = await requireActor();
  if (!actor.hotel || !actor.permissions.has("hotel.edit")) return <NoAccess />;
  const profile = await getProfile(actor);
  return (
    <>
      <PageHeader title="Hotel details" description="Bills, check-in and checkout times and prices read from this page." />
      <ProfileForm key={JSON.stringify(profile)} profile={profile} />
    </>
  );
}
