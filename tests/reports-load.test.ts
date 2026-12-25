import { beforeAll, describe, expect, it } from "vitest";
import type { Actor } from "@/server/auth";
import { listBrackets } from "@/server/gst";
import { getReport } from "@/server/reports";
import { createRoomType, createRooms } from "@/server/rooms";
import { rangeFor } from "@/shared/reports";
import { admin, createHotel, createSuperUser } from "./helpers";

let owner: Actor;
let hotelId: string;

// One financial year of a busy hotel: 100 rooms, each booked back to back in stays of 3 nights (12,200 bookings, 36,600 nights).
beforeAll(async () => {
  const hotel = await createHotel(await createSuperUser(), "Busy Hotel");
  hotelId = hotel.id;
  owner = await hotel.owner();
  const { rule } = await listBrackets(owner);
  const type = await createRoomType(owner, { name: "Double" });
  await createRooms(owner, Array.from({ length: 100 }, (_, i) => ({ number: String(100 + i), roomTypeId: type, pricePaise: 200_000, gstBracketId: rule.belowBracketId })));
  await admin.query(
    `with s as (
       select r.id as room_id, gen_random_uuid() as bid, date '2026-04-01' + (g * 3) as ci
       from hms.rooms r cross join generate_series(0, 121) g where r.hotel_id = $1
     ), b as (
       insert into hms.bookings (id, hotel_id, status, guest_name, guest_phone, check_in, check_out)
       select bid, $1, 'checked_out', 'Guest', '1', ci, ci + 3 from s returning id
     ), n as (
       insert into hms.booking_nights (booking_id, night, hotel_id, room_id, active, price_paise, listed_price_paise, prices_include_gst, gst_registered, gst_rate_bp, deductions)
       select bid, (ci + d)::date, $1, room_id, true, 200000, 200000, false, true, 500, '[{"name":"Site","kind":"percent","value":1000,"paise":20000}]'::jsonb
       from s cross join generate_series(0, 2) d returning 1
     )
     insert into hms.payments (id, hotel_id, booking_id, kind, amount_paise, method, paid_on, recorded_by, recorded_by_name)
     select gen_random_uuid(), $1, bid, 'payment', 600000, 'upi', ci, $2, 'x' from s`,
    [hotelId, owner.userId],
  );
  await admin.query("analyze hms.bookings; analyze hms.booking_nights; analyze hms.payments");
}, 180_000);

describe("a year of a hotel with 100 rooms", () => {
  it("makes the owner's report in under 3 seconds", async () => {
    const range = rangeFor("year", "2026-12-25");
    await getReport(owner, range); // the first call opens connections
    const started = performance.now();
    const report = await getReport(owner, range);
    const took = performance.now() - started;
    console.log(`report for ${report.bookings.length} bookings took ${Math.round(took)} ms`);
    expect(report.bookings.length).toBeGreaterThan(12_000);
    expect(report.nightsStayed).toBeGreaterThan(36_000);
    expect(took).toBeLessThan(3_000);
  }, 60_000);
});
