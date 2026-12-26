-- Undo of 20261226160000_foreign_guests. Apply it as a new migration. It erases the foreign guest details saved since.
ALTER TABLE "hms"."guests"
  DROP COLUMN "nationality", DROP COLUMN "date_of_birth", DROP COLUMN "passport_no", DROP COLUMN "passport_issue_date",
  DROP COLUMN "passport_expiry", DROP COLUMN "passport_issue_place", DROP COLUMN "visa_no", DROP COLUMN "visa_type",
  DROP COLUMN "visa_issue_date", DROP COLUMN "visa_expiry", DROP COLUMN "visa_issue_place", DROP COLUMN "arrived_india_on",
  DROP COLUMN "arrival_port", DROP COLUMN "purpose_of_visit", DROP COLUMN "next_destination", DROP COLUMN "address_abroad";
