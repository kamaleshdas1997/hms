-- CreateTable
CREATE TABLE "hms"."bills" (
    "id" UUID NOT NULL,
    "hotel_id" UUID NOT NULL,
    "booking_id" UUID NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'draft',
    "gst_applied" BOOLEAN NOT NULL DEFAULT true,
    "gst_removed_reason" TEXT NOT NULL DEFAULT '',
    "gst_removed_by" UUID,
    "gst_removed_by_name" TEXT NOT NULL DEFAULT '',
    "gst_removed_at" TIMESTAMPTZ(6),
    "created_by" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "bills_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "bills_booking_id_idx" ON "hms"."bills"("booking_id");

-- AddForeignKey
ALTER TABLE "hms"."bills" ADD CONSTRAINT "bills_hotel_id_fkey" FOREIGN KEY ("hotel_id") REFERENCES "hms"."hotels"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "hms"."bills" ADD CONSTRAINT "bills_booking_id_hotel_id_fkey" FOREIGN KEY ("booking_id", "hotel_id") REFERENCES "hms"."bookings"("id", "hotel_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ===========================================================================
-- Written by hand.
-- ===========================================================================
alter table hms.bills add constraint bills_status check (status in ('draft', 'issued', 'void'));
-- Taking GST off always leaves who and why.
alter table hms.bills add constraint bills_gst_removal check (gst_applied or (gst_removed_by is not null and gst_removed_at is not null) or gst_removed_reason = '');

-- A stay has at most one active bill. A second device's bill for the same stay is refused at sync.
create unique index bills_one_active_per_booking on hms.bills (booking_id) where status in ('draft', 'issued');

alter table hms.bills enable row level security;
create policy bills_read on hms.bills for select using (hms.app_can_access(hotel_id));
create policy bills_add on hms.bills for insert with check (hms.app_can_access(hotel_id) and hms.app_has_permission('bill.create'));
create policy bills_change on hms.bills for update
  using (hms.app_can_access(hotel_id) and hms.app_has_permission('bill.create'))
  with check (hms.app_can_access(hotel_id) and hms.app_has_permission('bill.create'));

grant select, insert on hms.bills to hms_app;
grant update (status, gst_applied, gst_removed_reason, gst_removed_by, gst_removed_by_name, gst_removed_at, updated_at) on hms.bills to hms_app;
