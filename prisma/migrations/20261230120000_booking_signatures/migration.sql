-- CreateTable
CREATE TABLE "hms"."booking_signatures" (
    "id" UUID NOT NULL,
    "hotel_id" UUID NOT NULL,
    "booking_id" UUID NOT NULL,
    "storage_path" TEXT NOT NULL,
    "mime" TEXT NOT NULL,
    "bytes" INTEGER NOT NULL,
    "consent_at" TIMESTAMPTZ(6) NOT NULL,
    "signed_at" TIMESTAMPTZ(6) NOT NULL,
    "created_by" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deleted_at" TIMESTAMPTZ(6),
    "erase_attempts" INTEGER NOT NULL DEFAULT 0,
    "erase_error" TEXT,

    CONSTRAINT "booking_signatures_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "booking_signatures_storage_path_key" ON "hms"."booking_signatures"("storage_path");

-- CreateIndex
CREATE INDEX "booking_signatures_hotel_id_booking_id_idx" ON "hms"."booking_signatures"("hotel_id", "booking_id");

-- AddForeignKey
ALTER TABLE "hms"."booking_signatures" ADD CONSTRAINT "booking_signatures_hotel_id_fkey" FOREIGN KEY ("hotel_id") REFERENCES "hms"."hotels"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "hms"."booking_signatures" ADD CONSTRAINT "booking_signatures_booking_id_hotel_id_fkey" FOREIGN KEY ("booking_id", "hotel_id") REFERENCES "hms"."bookings"("id", "hotel_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ===========================================================================
-- Written by hand.
-- ===========================================================================
alter table hms.booking_signatures add constraint booking_signatures_size check (bytes between 1 and 1048576);

alter table hms.booking_signatures enable row level security;
-- The list holds no picture. People who add or view guests' IDs, or who edit bookings, see that a booking was signed.
create policy booking_signatures_read on hms.booking_signatures for select
  using (hms.app_can_access(hotel_id) and (hms.app_has_permission('guest.edit') or hms.app_has_permission('guest.view_id') or hms.app_has_permission('booking.edit')));
create policy booking_signatures_add on hms.booking_signatures for insert
  with check (hms.app_can_access(hotel_id) and hms.app_has_permission('booking.edit'));

-- No update and no delete for the app: erasing is the retention job's work, run by the system.
grant select, insert on hms.booking_signatures to hms_app;
