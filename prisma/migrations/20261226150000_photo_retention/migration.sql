-- ID photo retention. The period is one setting for the whole app, counted from checkout. It starts empty,
-- which means nothing is deleted automatically.
CREATE TABLE "hms"."retention_settings" (
    "id" BOOLEAN NOT NULL DEFAULT true,
    "photo_retention_days" INTEGER,
    "updated_by" UUID,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "retention_settings_pkey" PRIMARY KEY ("id")
);

-- A photo that could not be erased is tried again at the next run, and the count and reason are kept.
ALTER TABLE "hms"."id_photos" ADD COLUMN "erase_attempts" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN "erase_error" TEXT;

-- ===========================================================================
-- Everything below is written by hand.
-- ===========================================================================

alter table hms.retention_settings add constraint retention_settings_one_row check (id);
alter table hms.retention_settings add constraint retention_settings_days check (photo_retention_days is null or photo_retention_days between 1 and 3650);
insert into hms.retention_settings (id) values (true) on conflict do nothing;

alter table hms.retention_settings enable row level security;
-- Devices and the super user's warning read it; only the super user changes it.
create policy retention_settings_read on hms.retention_settings for select using (true);
create policy retention_settings_change on hms.retention_settings for update using (hms.app_is_super()) with check (hms.app_is_super());
grant select on hms.retention_settings to hms_app;
grant update (photo_retention_days, updated_by, updated_at) on hms.retention_settings to hms_app;
