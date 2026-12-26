-- AlterTable
ALTER TABLE "hms"."guests" ADD COLUMN     "address_abroad" TEXT NOT NULL DEFAULT '',
ADD COLUMN     "arrival_port" TEXT NOT NULL DEFAULT '',
ADD COLUMN     "arrived_india_on" TEXT NOT NULL DEFAULT '',
ADD COLUMN     "date_of_birth" TEXT NOT NULL DEFAULT '',
ADD COLUMN     "nationality" TEXT NOT NULL DEFAULT 'Indian',
ADD COLUMN     "next_destination" TEXT NOT NULL DEFAULT '',
ADD COLUMN     "passport_expiry" TEXT NOT NULL DEFAULT '',
ADD COLUMN     "passport_issue_date" TEXT NOT NULL DEFAULT '',
ADD COLUMN     "passport_issue_place" TEXT NOT NULL DEFAULT '',
ADD COLUMN     "passport_no" TEXT NOT NULL DEFAULT '',
ADD COLUMN     "purpose_of_visit" TEXT NOT NULL DEFAULT '',
ADD COLUMN     "visa_expiry" TEXT NOT NULL DEFAULT '',
ADD COLUMN     "visa_issue_date" TEXT NOT NULL DEFAULT '',
ADD COLUMN     "visa_issue_place" TEXT NOT NULL DEFAULT '',
ADD COLUMN     "visa_no" TEXT NOT NULL DEFAULT '',
ADD COLUMN     "visa_type" TEXT NOT NULL DEFAULT '';

-- ===========================================================================
-- Everything below is written by hand.
-- ===========================================================================

-- The app may change the new columns, like the name, phone and address.
grant update (nationality, date_of_birth, passport_no, passport_issue_date, passport_expiry, passport_issue_place,
  visa_no, visa_type, visa_issue_date, visa_expiry, visa_issue_place, arrived_india_on, arrival_port,
  purpose_of_visit, next_destination, address_abroad) on hms.guests to hms_app;
