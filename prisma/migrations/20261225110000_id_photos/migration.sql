-- AlterTable
ALTER TABLE "hms"."guests" ADD COLUMN "consent_at" TIMESTAMPTZ(6);

-- CreateTable
CREATE TABLE "hms"."id_photos" (
    "id" UUID NOT NULL,
    "hotel_id" UUID NOT NULL,
    "guest_id" UUID NOT NULL,
    "slot" SMALLINT NOT NULL,
    "storage_path" TEXT NOT NULL,
    "mime" TEXT NOT NULL,
    "bytes" INTEGER NOT NULL,
    "created_by" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deleted_at" TIMESTAMPTZ(6),

    CONSTRAINT "id_photos_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "id_photos_storage_path_key" ON "hms"."id_photos"("storage_path");

-- AddForeignKey
ALTER TABLE "hms"."id_photos" ADD CONSTRAINT "id_photos_hotel_id_fkey" FOREIGN KEY ("hotel_id") REFERENCES "hms"."hotels"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "hms"."id_photos" ADD CONSTRAINT "id_photos_guest_id_hotel_id_fkey" FOREIGN KEY ("guest_id", "hotel_id") REFERENCES "hms"."guests"("id", "hotel_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ===========================================================================
-- Written by hand.
-- ===========================================================================
alter table hms.id_photos add constraint id_photos_slot check (slot in (1, 2));
alter table hms.id_photos add constraint id_photos_size check (bytes between 1 and 10485760);
-- At most two photos per guest: the slots are the limit, and the database holds it.
create unique index id_photos_one_per_slot on hms.id_photos (guest_id, slot) where deleted_at is null;

alter table hms.id_photos enable row level security;
-- The list of photos is only for people who add or view them, and holds no picture.
create policy id_photos_read on hms.id_photos for select
  using (hms.app_can_access(hotel_id) and (hms.app_has_permission('guest.edit') or hms.app_has_permission('guest.view_id')));
create policy id_photos_add on hms.id_photos for insert
  with check (hms.app_can_access(hotel_id) and hms.app_has_permission('guest.edit'));

-- No update and no delete for the app: erasing photos is the retention job's work, run by the system.
grant select, insert on hms.id_photos to hms_app;
grant update (consent_at) on hms.guests to hms_app;
