-- ===========================================================================
-- Written by hand.
-- ===========================================================================
-- A device's copy of a booking says whether its guest's signature is saved (the read-only view of a checked-out booking shows it).
-- So a signature that arrives or is erased raises the hotel's data version, like the tables of the snapshot do
-- (see 20261230100000_data_versions).
create trigger booking_signatures_version_insert after insert on hms.booking_signatures
  referencing new table as changed_rows for each statement execute function hms.bump_hotel_version();
create trigger booking_signatures_version_update after update on hms.booking_signatures
  referencing new table as changed_rows for each statement execute function hms.bump_hotel_version();
