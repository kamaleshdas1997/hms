-- The app's own details, kept by the app owner (the super user): the name shown at the top of the menu, and the
-- company's mail, GST number, address, phone number and an optional logo. There is one row for the whole app.
CREATE TABLE "hms"."app_settings" (
    "id" BOOLEAN NOT NULL DEFAULT true,
    "name" TEXT NOT NULL DEFAULT 'Hotel management',
    "email" TEXT,
    "gstin" TEXT,
    "address" TEXT,
    "phone" TEXT,
    "logo" TEXT,
    "updated_by" UUID,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "app_settings_pkey" PRIMARY KEY ("id")
);

-- ===========================================================================
-- Everything below is written by hand.
-- ===========================================================================

alter table hms.app_settings add constraint app_settings_one_row check (id);
alter table hms.app_settings add constraint app_settings_name check (length(btrim(name)) between 1 and 80);
alter table hms.app_settings add constraint app_settings_gstin check (gstin is null or gstin ~ '^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$');
-- The logo is a small picture kept as a data URL; only these picture types, and at most about 150 KB.
alter table hms.app_settings add constraint app_settings_logo check (logo is null or (length(logo) <= 200000 and logo ~ '^data:image/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$'));
insert into hms.app_settings (id) values (true) on conflict do nothing;

alter table hms.app_settings enable row level security;
-- Every signed-in person reads the name for the menu; only the super user changes it.
create policy app_settings_read on hms.app_settings for select using (true);
create policy app_settings_change on hms.app_settings for update using (hms.app_is_super()) with check (hms.app_is_super());
grant select on hms.app_settings to hms_app;
grant update (name, email, gstin, address, phone, logo, updated_by, updated_at) on hms.app_settings to hms_app;
