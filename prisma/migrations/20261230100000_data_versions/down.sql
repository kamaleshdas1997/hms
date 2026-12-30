-- Undo of 20261230100000_data_versions. Apply it as a new migration. Devices then have no number to ask for and download the
-- snapshot each time, as before.
drop trigger if exists hotels_version_update on hms.hotels;
do $$
declare t text;
begin
  foreach t in array array[
    'room_types', 'rooms', 'room_deductions', 'bookings', 'booking_nights', 'booking_guests', 'guests', 'id_photos',
    'payments', 'room_status', 'bills', 'credit_notes', 'role_permissions', 'hotel_members', 'subscriptions', 'devices'
  ] loop
    execute format('drop trigger if exists %I on hms.%I', t || '_version_insert', t);
    execute format('drop trigger if exists %I on hms.%I', t || '_version_update', t);
    execute format('drop trigger if exists %I on hms.%I', t || '_version_delete', t);
  end loop;
end $$;
drop function if exists hms.bump_hotel_version();
drop function if exists hms.bump_hotel_version_self();
drop table if exists hms.hotel_data_versions;
