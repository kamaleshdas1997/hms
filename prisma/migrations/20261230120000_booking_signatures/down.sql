-- Undo of 20261230120000_booking_signatures. Apply it as a new migration. It erases the list of signatures: the pictures stay in
-- private storage until they are removed there by hand.
drop table if exists hms.booking_signatures;
