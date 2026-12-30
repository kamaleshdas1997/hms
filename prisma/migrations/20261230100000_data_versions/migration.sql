-- CreateTable
CREATE TABLE "hms"."hotel_data_versions" (
    "hotel_id" UUID NOT NULL,
    "version" BIGINT NOT NULL DEFAULT 0,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "hotel_data_versions_pkey" PRIMARY KEY ("hotel_id")
);

-- AddForeignKey
ALTER TABLE "hms"."hotel_data_versions" ADD CONSTRAINT "hotel_data_versions_hotel_id_fkey" FOREIGN KEY ("hotel_id") REFERENCES "hms"."hotels"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ===========================================================================
-- Written by hand.
-- ===========================================================================

-- The app only reads its hotel's number. The triggers below, which run as the owner, are the only writers.
alter table hms.hotel_data_versions enable row level security;
create policy hotel_data_versions_read on hms.hotel_data_versions for select using (hms.app_can_access(hotel_id));
grant select on hms.hotel_data_versions to hms_app;

-- Raises the number of every hotel that has a row in the statement's changed rows. One raise per statement and hotel, however
-- many rows it touched: adding 500 rooms raises it once. `changed_rows` is the transition table each trigger below names.
create function hms.bump_hotel_version() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  insert into hms.hotel_data_versions (hotel_id, version)
    select distinct hotel_id, 1 from changed_rows
  on conflict (hotel_id) do update set version = hms.hotel_data_versions.version + 1, updated_at = now();
  return null;
end $$;

-- The same for the hotels table, where the hotel's id is `id`.
create function hms.bump_hotel_version_self() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  insert into hms.hotel_data_versions (hotel_id, version)
    select distinct id, 1 from changed_rows
  on conflict (hotel_id) do update set version = hms.hotel_data_versions.version + 1, updated_at = now();
  return null;
end $$;

-- Every table whose rows are in a device's snapshot. A device asks for this number before it downloads anything.
do $$
declare t text;
begin
  foreach t in array array[
    'room_types', 'rooms', 'room_deductions', 'bookings', 'booking_nights', 'booking_guests', 'guests', 'id_photos',
    'payments', 'room_status', 'bills', 'credit_notes', 'role_permissions', 'hotel_members', 'subscriptions', 'devices'
  ] loop
    execute format('create trigger %I after insert on hms.%I referencing new table as changed_rows for each statement execute function hms.bump_hotel_version()', t || '_version_insert', t);
    execute format('create trigger %I after update on hms.%I referencing new table as changed_rows for each statement execute function hms.bump_hotel_version()', t || '_version_update', t);
    execute format('create trigger %I after delete on hms.%I referencing old table as changed_rows for each statement execute function hms.bump_hotel_version()', t || '_version_delete', t);
  end loop;
end $$;

create trigger hotels_version_update after update on hms.hotels
  referencing new table as changed_rows for each statement execute function hms.bump_hotel_version_self();
