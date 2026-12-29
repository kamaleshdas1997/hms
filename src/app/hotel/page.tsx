import type { Metadata } from "next";
import Link from "next/link";
import { ArrowRight, BedDouble, BookText, CalendarDays, DoorOpen, LogIn, LogOut, Plus, Users } from "lucide-react";
import { Chip, PageHeader, StatCard, StatGrid, LinkButton } from "@/components/ui";
import { listBookings } from "@/server/bookings";
import { getProfile } from "@/server/hotel-profile";
import { requireActor } from "@/server/request";
import { listRooms } from "@/server/rooms";
import { todayView, type BookingRecord } from "@/shared/bookings";
import { dayOf } from "@/shared/offline";

export const metadata: Metadata = { title: "Home" };

const shortcuts = [
  { href: "/desk#today", label: "Today", note: "Arrivals and departures", icon: LogIn },
  { href: "/desk#bookings", label: "Bookings", note: "Find, open and change", icon: BookText },
  { href: "/desk#calendar", label: "Calendar", note: "Rooms by date", icon: CalendarDays },
  { href: "/desk#rooms", label: "Room status", note: "Clean, dirty, repair", icon: BedDouble },
];

export default async function HotelHomePage() {
  const actor = await requireActor();
  if (!actor.hotel) {
    return <PageHeader title="No hotel to show" description="Your login is not linked to a hotel. Ask the hotel owner to add you again." />;
  }
  // One read for the bookings of today, one for the rooms and one for the profile, however many bookings there are.
  const profile = await getProfile(actor);
  const today = dayOf(new Date(), profile.timeZone);
  const [rooms, bookings] = await Promise.all([listRooms(actor), listBookings(actor, { from: today, to: today })]);
  const view = todayView(bookings, today);
  const number = new Map(rooms.map((r) => [r.id, r.number]));
  const roomsOf = (b: BookingRecord) => [...new Set(b.nights.map((n) => number.get(n.roomId) ?? "?"))].join(", ");
  const canBook = actor.permissions.has("booking.edit");
  const inHotel = view.staying.length + view.departures.length;
  const lists = [
    { title: "Arriving today", empty: "Nobody is due to arrive.", rows: view.arrivals, tone: "neutral" as const },
    { title: "Leaving today", empty: "Nobody is due to leave.", rows: view.departures, tone: "warning" as const },
  ];
  return (
    <>
      <PageHeader
        title={`Welcome, ${actor.name}`}
        description={`${actor.hotel.name} · ${actor.hotel.role === "owner" ? "Owner" : "Manager"}`}
        actions={canBook && <LinkButton href="/desk#booking/new"><Plus className="size-4" aria-hidden="true" />New booking</LinkButton>}
      />
      <StatGrid>
        <StatCard label="Arriving today" value={view.arrivals.length} icon={LogIn} />
        <StatCard label="Leaving today" value={view.departures.length} icon={LogOut} />
        <StatCard label="Guests in the hotel" value={inHotel} icon={Users} />
        <StatCard label="Rooms" value={rooms.filter((r) => !r.hidden).length} icon={DoorOpen} />
      </StatGrid>
      <div className="mb-6 grid gap-3 lg:grid-cols-2">
        {lists.map((l) => (
          <section key={l.title} aria-label={l.title} className="rounded-xl border border-line bg-card p-5 shadow-sm">
            <h2 className="m-0 mb-3 text-base">{l.title}</h2>
            {l.rows.length === 0 ? (
              <p className="m-0 text-sm text-muted-foreground">{l.empty}</p>
            ) : (
              <ul className="m-0 flex list-none flex-col divide-y divide-line p-0">
                {l.rows.map((b) => (
                  <li key={b.id} className="flex items-center justify-between gap-3 py-2.5 first:pt-0 last:pb-0">
                    <div className="min-w-0">
                      <strong className="block truncate text-sm">{b.guestName}</strong>
                      <span className="text-xs text-muted-foreground">{b.nights.length} {b.nights.length === 1 ? "night" : "nights"}</span>
                    </div>
                    <Chip tone={l.tone}>Room {roomsOf(b)}</Chip>
                  </li>
                ))}
              </ul>
            )}
          </section>
        ))}
      </div>
      <h2 className="mb-3 mt-0 text-base">Go to</h2>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {shortcuts.map(({ href, label, note, icon: Icon }) => (
          <Link key={href} href={href} className="group flex flex-col gap-3 rounded-xl border border-line bg-card p-4 text-foreground no-underline shadow-sm transition-all hover:-translate-y-0.5 hover:shadow-md">
            <span aria-hidden="true" className="grid size-9 place-items-center rounded-lg bg-primary text-primary-foreground"><Icon className="size-4" /></span>
            <span>
              <strong className="flex items-center justify-between text-sm">{label}<ArrowRight className="size-4 text-muted-foreground transition-transform group-hover:translate-x-0.5" aria-hidden="true" /></strong>
              <span className="text-xs text-muted-foreground">{note}</span>
            </span>
          </Link>
        ))}
      </div>
    </>
  );
}
