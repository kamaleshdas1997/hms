"use client";

import { SkeletonPanel } from "@/components/skeleton";
import { LinkButton, StatCard, StatGrid } from "@/components/ui";
import { todayView, totalsOf } from "@/shared/bookings";
import { rupees } from "@/shared/money";
import { dayOf } from "@/shared/offline";
import { balance } from "@/shared/payments";
import { useDeskData } from "./bookings";

/** The first screen of the front desk: what is happening today, worked out from the device's own copy. */
export function DeskOverview() {
  const data = useDeskData();
  if (!data || !data.hotel) return <SkeletonPanel kind="overview" />;
  const today = dayOf(new Date(), data.hotel.timeZone);
  const view = todayView(data.bookings, today);
  const inHotel = [...view.staying, ...view.departures];
  const due = inHotel.reduce((sum, b) => sum + Math.max(0, balance(totalsOf(b).totalPaise, data.payments.filter((p) => p.bookingId === b.id)).duePaise), 0);
  const ready = data.roomStatus.filter((r) => r.status === "clean").length;
  return (
    <section aria-label="Overview">
      <StatGrid>
        <StatCard label="Arriving today" value={view.arrivals.length} />
        <StatCard label="Leaving today" value={view.departures.length} />
        <StatCard label="In the hotel" value={inHotel.length} note={`${rupees(due)} still to pay`} />
        <StatCard label="Rooms ready" value={ready} note={`of ${data.rooms.length} rooms`} />
      </StatGrid>
      <div className="flex flex-wrap gap-2">
        {data.permissions.includes("booking.edit") && <LinkButton href="#booking/new">New booking</LinkButton>}
        <LinkButton variant="secondary" href="#today">Today</LinkButton>
        <LinkButton variant="secondary" href="#calendar">Calendar</LinkButton>
      </div>
    </section>
  );
}
