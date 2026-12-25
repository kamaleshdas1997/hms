-- CreateTable
CREATE TABLE "hms"."bookings" (
    "id" UUID NOT NULL,
    "hotel_id" UUID NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'booked',
    "guest_name" TEXT NOT NULL,
    "guest_phone" TEXT NOT NULL,
    "guest_address" TEXT NOT NULL DEFAULT '',
    "check_in" DATE NOT NULL,
    "check_out" DATE NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "bookings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "hms"."booking_nights" (
    "booking_id" UUID NOT NULL,
    "night" DATE NOT NULL,
    "hotel_id" UUID NOT NULL,
    "room_id" UUID NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "price_paise" INTEGER NOT NULL,
    "listed_price_paise" INTEGER NOT NULL,
    "prices_include_gst" BOOLEAN NOT NULL,
    "gst_registered" BOOLEAN NOT NULL,
    "gst_rate_bp" INTEGER NOT NULL,
    "deductions" JSONB NOT NULL DEFAULT '[]',

    CONSTRAINT "booking_nights_pkey" PRIMARY KEY ("booking_id","night")
);

-- CreateIndex
CREATE UNIQUE INDEX "bookings_id_hotel_id_key" ON "hms"."bookings"("id", "hotel_id");

-- CreateIndex
CREATE INDEX "bookings_hotel_id_check_in_idx" ON "hms"."bookings"("hotel_id", "check_in");

-- CreateIndex
CREATE INDEX "booking_nights_room_id_night_idx" ON "hms"."booking_nights"("room_id", "night");

-- AddForeignKey
ALTER TABLE "hms"."bookings" ADD CONSTRAINT "bookings_hotel_id_fkey" FOREIGN KEY ("hotel_id") REFERENCES "hms"."hotels"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "hms"."booking_nights" ADD CONSTRAINT "booking_nights_booking_id_hotel_id_fkey" FOREIGN KEY ("booking_id", "hotel_id") REFERENCES "hms"."bookings"("id", "hotel_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "hms"."booking_nights" ADD CONSTRAINT "booking_nights_room_id_hotel_id_fkey" FOREIGN KEY ("room_id", "hotel_id") REFERENCES "hms"."rooms"("id", "hotel_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ===========================================================================
-- Written by hand.
-- ===========================================================================
alter table hms.bookings add constraint bookings_status check (status in ('booked', 'checked_in', 'checked_out', 'cancelled', 'no_show'));
alter table hms.bookings add constraint bookings_dates check (check_out > check_in and check_out - check_in <= 366);
alter table hms.booking_nights add constraint booking_nights_money check
  (price_paise between 0 and 1000000000 and listed_price_paise between 0 and 1000000000 and gst_rate_bp between 0 and 10000);

-- The rule itself: a room holds at most one active booking on a night. Checkout day is not a night,
-- so a guest can check in on the day another checks out. This is a unique index, so two bookings
-- saved at the same moment cannot both win.
create unique index booking_nights_one_active_per_room on hms.booking_nights (room_id, night) where active;

-- A cancelled or no-show booking frees its room. The database keeps the nights in step with the status.
create function hms.booking_status_frees_nights() returns trigger language plpgsql as $$
begin
  if new.status is distinct from old.status then
    update hms.booking_nights set active = (new.status in ('booked', 'checked_in', 'checked_out')) where booking_id = new.id;
  end if;
  return new;
end $$;
create trigger bookings_status_nights after update of status on hms.bookings
  for each row execute function hms.booking_status_frees_nights();

alter table hms.bookings enable row level security;
alter table hms.booking_nights enable row level security;

create policy bookings_read on hms.bookings for select using (hms.app_can_access(hotel_id));
create policy booking_nights_read on hms.booking_nights for select using (hms.app_can_access(hotel_id));
create policy bookings_add on hms.bookings for insert
  with check (hms.app_can_access(hotel_id) and hms.app_has_permission('booking.edit'));
create policy bookings_change on hms.bookings for update
  using (hms.app_can_access(hotel_id) and hms.app_has_permission('booking.edit'))
  with check (hms.app_can_access(hotel_id) and hms.app_has_permission('booking.edit'));
create policy booking_nights_add on hms.booking_nights for insert
  with check (hms.app_can_access(hotel_id) and hms.app_has_permission('booking.edit'));
create policy booking_nights_change on hms.booking_nights for update
  using (hms.app_can_access(hotel_id) and hms.app_has_permission('booking.edit'))
  with check (hms.app_can_access(hotel_id) and hms.app_has_permission('booking.edit'));
-- Moving or shortening a stay replaces its nights. The change is in the audit log.
create policy booking_nights_remove on hms.booking_nights for delete
  using (hms.app_can_access(hotel_id) and hms.app_has_permission('booking.edit'));

-- Bookings are never erased: they are cancelled.
grant select, insert on hms.bookings, hms.booking_nights to hms_app;
grant update (status, guest_name, guest_phone, guest_address, check_in, check_out, updated_at) on hms.bookings to hms_app;
grant update (active) on hms.booking_nights to hms_app;
grant delete on hms.booking_nights to hms_app;
