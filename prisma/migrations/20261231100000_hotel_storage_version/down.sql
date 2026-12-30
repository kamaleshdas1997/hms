-- Undo of 20261231100000_hotel_storage_version. Apply it as a new migration. A device then notices a change of its hotel's photo
-- store only at its next full download (within the usual refresh time).
drop trigger if exists hotel_storage_version_insert on hms.hotel_storage;
drop trigger if exists hotel_storage_version_update on hms.hotel_storage;
