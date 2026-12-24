import type { Metadata } from "next";
import { Shell } from "@/components/shell";
import { requireActor } from "@/server/request";
import { PERMISSIONS } from "@/shared/permissions";

export const metadata: Metadata = { title: "Home" };

export default async function HotelHomePage() {
  const actor = await requireActor();
  if (!actor.hotel) {
    return (
      <Shell actor={actor}>
        <h1>No hotel to show</h1>
        <p>Your login is not linked to a hotel. Ask the hotel owner to add you again.</p>
      </Shell>
    );
  }
  return (
    <Shell actor={actor}>
      <h1>Welcome, {actor.name}</h1>
      <p>
        You are {actor.hotel.role === "owner" ? "an owner" : "a manager"} of {actor.hotel.name}.
        Rooms, bookings, billing and reports are not built yet. You will be able to:
      </p>
      <ul>
        {PERMISSIONS.filter((p) => actor.permissions.has(p.code)).map((p) => (
          <li key={p.code}>{p.can}</li>
        ))}
      </ul>
    </Shell>
  );
}
