-- ===========================================================================
-- Written by hand.
-- ===========================================================================
-- A device keeps a copy of whether its hotel's ID photos can be saved (the booking screen switches them off while a hotel on
-- Google Drive has not connected it). So a change of the store or of its connection raises the hotel's data version, like the
-- tables of the snapshot do (see 20261230100000_data_versions).
create trigger hotel_storage_version_insert after insert on hms.hotel_storage
  referencing new table as changed_rows for each statement execute function hms.bump_hotel_version();
create trigger hotel_storage_version_update after update on hms.hotel_storage
  referencing new table as changed_rows for each statement execute function hms.bump_hotel_version();
