-- CreateTable
CREATE TABLE "hms"."hotel_storage" (
    "hotel_id" UUID NOT NULL,
    "provider" TEXT NOT NULL DEFAULT 'supabase',
    "google_email" TEXT,
    "folder_id" TEXT,
    "refresh_token_enc" TEXT,
    "connected_at" TIMESTAMPTZ(6),
    "connected_by" UUID,
    "updated_by" UUID,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "hotel_storage_pkey" PRIMARY KEY ("hotel_id")
);

-- AddForeignKey
ALTER TABLE "hms"."hotel_storage" ADD CONSTRAINT "hotel_storage_hotel_id_fkey" FOREIGN KEY ("hotel_id") REFERENCES "hms"."hotels"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ===========================================================================
-- Written by hand.
-- ===========================================================================
alter table hms.hotel_storage add constraint hotel_storage_provider check (provider in ('supabase', 'google_drive'));
-- A connected hotel has all three: the folder, the Google account and the (encrypted) token. Never one without the others.
alter table hms.hotel_storage add constraint hotel_storage_connection check (
  (folder_id is null and refresh_token_enc is null and google_email is null and connected_at is null)
  or (folder_id is not null and refresh_token_enc is not null and google_email is not null and connected_at is not null));

-- Which store each file is in is told by its reference (see src/server/photo-store.ts), so files stored before a switch stay readable.
alter table hms.hotel_storage enable row level security;
-- Everyone who works in the hotel may read it: saving and opening a photo needs to know where the hotel's files are. The token is
-- encrypted with a key that is not in the database, and the app never sends it to a browser.
-- The super user reads every hotel's row for the list of hotels.
create policy hotel_storage_read on hms.hotel_storage for select using (hms.app_is_super() or hms.app_can_access(hotel_id));
-- Only the owner (or the super user) writes. Who may change which column is the app's rule (src/server/hotel-storage.ts): the super
-- user chooses the store, the owner connects it.
create policy hotel_storage_add on hms.hotel_storage for insert
  with check (hms.app_can_access(hotel_id) and (hms.app_is_super() or hms.app_hotel_role() = 'owner'));
create policy hotel_storage_change on hms.hotel_storage for update
  using (hms.app_can_access(hotel_id) and (hms.app_is_super() or hms.app_hotel_role() = 'owner'))
  with check (hms.app_can_access(hotel_id) and (hms.app_is_super() or hms.app_hotel_role() = 'owner'));

-- No delete: a hotel that goes back to Supabase keeps its row, with the provider changed.
grant select, insert, update on hms.hotel_storage to hms_app;
