-- CreateTable
CREATE TABLE "hms"."payments" (
    "id" UUID NOT NULL,
    "hotel_id" UUID NOT NULL,
    "booking_id" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "amount_paise" INTEGER NOT NULL,
    "method" TEXT NOT NULL,
    "paid_on" DATE NOT NULL,
    "note" TEXT NOT NULL DEFAULT '',
    "reason" TEXT NOT NULL DEFAULT '',
    "reverses_id" UUID,
    "recorded_by" UUID NOT NULL,
    "recorded_by_name" TEXT NOT NULL,
    "device_time" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "payments_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "payments_reverses_id_key" ON "hms"."payments"("reverses_id");

-- CreateIndex
CREATE INDEX "payments_booking_id_idx" ON "hms"."payments"("booking_id");

-- AddForeignKey
ALTER TABLE "hms"."payments" ADD CONSTRAINT "payments_hotel_id_fkey" FOREIGN KEY ("hotel_id") REFERENCES "hms"."hotels"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "hms"."payments" ADD CONSTRAINT "payments_booking_id_hotel_id_fkey" FOREIGN KEY ("booking_id", "hotel_id") REFERENCES "hms"."bookings"("id", "hotel_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ===========================================================================
-- Written by hand.
-- ===========================================================================
alter table hms.payments add constraint payments_kind check (kind in ('payment', 'refund', 'reversal'));
alter table hms.payments add constraint payments_method check (method in ('cash', 'upi', 'card'));
alter table hms.payments add constraint payments_amount check (amount_paise between 1 and 1000000000);
alter table hms.payments add constraint payments_reversal check ((kind = 'reversal') = (reverses_id is not null));

alter table hms.payments enable row level security;
create policy payments_read on hms.payments for select using (hms.app_can_access(hotel_id));
-- Adding an entry needs the payment permission; giving money back needs the refund permission.
create policy payments_add on hms.payments for insert with check (
  hms.app_can_access(hotel_id)
  and ((kind in ('payment', 'reversal') and hms.app_has_permission('payment.record'))
    or (kind = 'refund' and hms.app_has_permission('payment.refund')))
);

-- The ledger only grows: no update and no delete for the app, whoever asks.
grant select, insert on hms.payments to hms_app;
