import type { Metadata } from "next";
import { PageHeader } from "@/components/ui";
import { NoAccess } from "@/components/shell";
import { getProfile } from "@/server/hotel-profile";
import { checkConnection, getStorage } from "@/server/hotel-storage";
import { requireActor } from "@/server/request";
import { DriveCard } from "./drive-card";
import { ProfileForm } from "./profile-form";

export const metadata: Metadata = { title: "Hotel details" };

export default async function HotelSettingsPage({ searchParams }: { searchParams: Promise<{ drive?: string; why?: string }> }) {
  const actor = await requireActor();
  if (!actor.hotel || !actor.permissions.has("hotel.edit")) return <NoAccess />;
  const profile = await getProfile(actor);
  const query = await searchParams;
  // Everyone here sees whether Drive is connected; only the owner connects it. Asking Google is one call, made only here.
  const isOwner = actor.hotel.role === "owner";
  const storage = await getStorage(actor);
  const health = isOwner && storage.provider === "google_drive" && storage.connected ? await checkConnection(actor) : null;
  return (
    <>
      <PageHeader title="Hotel details" description="Bills, check-in and checkout times and prices read from this page." />
      <ProfileForm key={JSON.stringify(profile)} profile={profile} />
      {storage.provider === "google_drive" && <DriveCard storage={storage} health={health} result={query.drive} why={query.why} canConnect={isOwner} />}
    </>
  );
}
