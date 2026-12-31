-- Undo of 20261231120000_signatures_version. Apply it as a new migration. A device then learns of a new signature at its next full
-- download (within the usual refresh time).
drop trigger if exists booking_signatures_version_insert on hms.booking_signatures;
drop trigger if exists booking_signatures_version_update on hms.booking_signatures;
