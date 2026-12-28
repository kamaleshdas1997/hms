import type { Metadata } from "next";
import { PageHeader, LinkButton, StatCard, StatGrid, Card } from "@/components/ui";
import { listBookings } from "@/server/bookings";
import { getProfile } from "@/server/hotel-profile";
import { requireActor } from "@/server/request";
import { listRooms } from "@/server/rooms";
import { todayView } from "@/shared/bookings";
import { dayOf } from "@/shared/offline";

export const metadata: Metadata = { title: "Home" };

export default async function HotelHomePage() {
  const actor = await requireActor();
  if (!actor.hotel) {
    return (
      <>
        <PageHeader title="No hotel to show" description="Your login is not linked to a hotel. Ask the hotel owner to add you again." />
      </>
    );
  }
  // One read for the bookings around today, one for the rooms and one for the profile, however many bookings there are.
  const profile = await getProfile(actor);
  const today = dayOf(new Date(), profile.timeZone);
  const [rooms, bookings] = await Promise.all([listRooms(actor), listBookings(actor, { from: today, to: today })]);
  const view = todayView(bookings, today);
  const visible = rooms.filter((r) => !r.hidden).length;
  return (
    <>
      <PageHeader
        title={`Welcome, ${actor.name}`}
        description={`${actor.hotel.name}. You are ${actor.hotel.role === "owner" ? "an owner" : "a manager"} here.`}
        actions={<LinkButton href="/desk#booking/new">New booking</LinkButton>}
      />
      <StatGrid>
        <StatCard label="Arriving today" value={view.arrivals.length} />
        <StatCard label="Leaving today" value={view.departures.length} />
        <StatCard label="Guests in the hotel" value={view.staying.length + view.departures.length} />
        <StatCard label="Rooms" value={visible} />
      </StatGrid>
      <Card>
        <h2>Where to next</h2>
        <div className="flex flex-wrap gap-2">
          <LinkButton variant="secondary" href="/desk#today">Today</LinkButton>
          <LinkButton variant="secondary" href="/desk#calendar">Calendar</LinkButton>
          <LinkButton variant="secondary" href="/desk#bookings">Bookings</LinkButton>
          <LinkButton variant="secondary" href="/hotel/rooms">Rooms</LinkButton>
        </div>
      </Card>
    </>
  );
}
