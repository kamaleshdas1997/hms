-- AlterTable
ALTER TABLE "hms"."bookings" ADD COLUMN     "charges" JSONB NOT NULL DEFAULT '[]',
ADD COLUMN     "checked_in_at" TIMESTAMPTZ(6),
ADD COLUMN     "checked_out_at" TIMESTAMPTZ(6);

-- ===========================================================================
-- Written by hand.
-- ===========================================================================
grant update (checked_in_at, checked_out_at, charges) on hms.bookings to hms_app;
