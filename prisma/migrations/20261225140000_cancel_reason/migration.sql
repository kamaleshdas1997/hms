-- AlterTable
ALTER TABLE "hms"."bookings" ADD COLUMN     "cancel_reason" TEXT NOT NULL DEFAULT '';

-- ===========================================================================
-- Written by hand.
-- ===========================================================================
grant update (cancel_reason) on hms.bookings to hms_app;
