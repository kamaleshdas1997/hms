-- Undo of 20261231090000_hotel_storage. Apply it as a new migration. It forgets which hotels chose Google Drive and their connections.
-- Files already in a Drive stay there, but the app can no longer read them: reconnect first if any matter.
drop table if exists hms.hotel_storage;
