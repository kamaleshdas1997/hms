-- AlterTable
ALTER TABLE "hms"."guests" ADD COLUMN     "id_last4" TEXT NOT NULL DEFAULT '',
ADD COLUMN     "id_number_enc" TEXT NOT NULL DEFAULT '',
ADD COLUMN     "id_type" TEXT NOT NULL DEFAULT '',
ADD COLUMN     "id_type_other" TEXT NOT NULL DEFAULT '';

-- ===========================================================================
-- Everything below is written by hand.
-- ===========================================================================

-- "" is a guest saved before IDs were asked for. "other" needs the name of the ID.
alter table hms.guests add constraint guests_id_type check (id_type in ('', 'aadhaar', 'driving_licence', 'passport', 'other'));
alter table hms.guests add constraint guests_id_type_other check (id_type <> 'other' or length(btrim(id_type_other)) > 0);
-- The number is kept encrypted by the app before it reaches the database. Only its last 4 characters are readable here.
alter table hms.guests add constraint guests_id_last4 check (length(id_last4) <= 4);

grant update (id_type, id_type_other, id_number_enc, id_last4) on hms.guests to hms_app;
