-- CreateTable
CREATE TABLE "hms"."guests" (
    "id" UUID NOT NULL,
    "hotel_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "phone" TEXT NOT NULL,
    "address" TEXT NOT NULL DEFAULT '',
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "guests_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "hms"."booking_guests" (
    "booking_id" UUID NOT NULL,
    "guest_id" UUID NOT NULL,
    "hotel_id" UUID NOT NULL,
    "is_main" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "booking_guests_pkey" PRIMARY KEY ("booking_id","guest_id")
);

-- CreateIndex
CREATE UNIQUE INDEX "guests_id_hotel_id_key" ON "hms"."guests"("id", "hotel_id");

-- CreateIndex
CREATE INDEX "guests_hotel_id_name_idx" ON "hms"."guests"("hotel_id", "name");

-- AddForeignKey
ALTER TABLE "hms"."guests" ADD CONSTRAINT "guests_hotel_id_fkey" FOREIGN KEY ("hotel_id") REFERENCES "hms"."hotels"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "hms"."booking_guests" ADD CONSTRAINT "booking_guests_booking_id_hotel_id_fkey" FOREIGN KEY ("booking_id", "hotel_id") REFERENCES "hms"."bookings"("id", "hotel_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "hms"."booking_guests" ADD CONSTRAINT "booking_guests_guest_id_hotel_id_fkey" FOREIGN KEY ("guest_id", "hotel_id") REFERENCES "hms"."guests"("id", "hotel_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ===========================================================================
-- Written by hand.
-- ===========================================================================
alter table hms.guests add constraint guests_text check (length(btrim(name)) between 1 and 120 and length(btrim(phone)) between 1 and 30 and length(address) <= 300);

-- One main guest per booking, enforced by the database.
create unique index booking_guests_one_main on hms.booking_guests (booking_id) where is_main;

alter table hms.guests enable row level security;
alter table hms.booking_guests enable row level security;

create policy guests_read on hms.guests for select using (hms.app_can_access(hotel_id));
create policy booking_guests_read on hms.booking_guests for select using (hms.app_can_access(hotel_id));
create policy guests_add on hms.guests for insert
  with check (hms.app_can_access(hotel_id) and hms.app_has_permission('guest.edit'));
create policy guests_change on hms.guests for update
  using (hms.app_can_access(hotel_id) and hms.app_has_permission('guest.edit'))
  with check (hms.app_can_access(hotel_id) and hms.app_has_permission('guest.edit'));
create policy booking_guests_add on hms.booking_guests for insert
  with check (hms.app_can_access(hotel_id) and hms.app_has_permission('guest.edit'));
create policy booking_guests_change on hms.booking_guests for update
  using (hms.app_can_access(hotel_id) and hms.app_has_permission('guest.edit'))
  with check (hms.app_can_access(hotel_id) and hms.app_has_permission('guest.edit'));
create policy booking_guests_remove on hms.booking_guests for delete
  using (hms.app_can_access(hotel_id) and hms.app_has_permission('guest.edit'));

-- A guest is a person's record and is kept. Taking a guest off a booking removes only the link.
grant select, insert on hms.guests, hms.booking_guests to hms_app;
grant update (name, phone, address, updated_at) on hms.guests to hms_app;
grant update (is_main) on hms.booking_guests to hms_app;
grant delete on hms.booking_guests to hms_app;
