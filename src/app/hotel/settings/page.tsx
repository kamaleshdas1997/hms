import type { Metadata } from "next";
import { NoAccess, Shell } from "@/components/shell";
import { getProfile } from "@/server/hotel-profile";
import { requireActor } from "@/server/request";
import { ProfileForm } from "./profile-form";

export const metadata: Metadata = { title: "Hotel details" };

export default async function HotelSettingsPage() {
  const actor = await requireActor();
  if (!actor.hotel || !actor.permissions.has("hotel.edit")) return <Shell actor={actor}><NoAccess /></Shell>;
  const profile = await getProfile(actor);
  return (
    <Shell actor={actor}>
      <h1>Hotel details</h1>
      <p>Bills, check-in and checkout times and prices read from this page.</p>
      <ProfileForm key={JSON.stringify(profile)} profile={profile} />
    </Shell>
  );
}
