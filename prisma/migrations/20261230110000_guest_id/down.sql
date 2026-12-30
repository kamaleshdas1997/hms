-- Undo of 20261230110000_guest_id. Apply it as a new migration. It erases the ID types and numbers saved since.
ALTER TABLE "hms"."guests"
  DROP CONSTRAINT IF EXISTS guests_id_type, DROP CONSTRAINT IF EXISTS guests_id_type_other, DROP CONSTRAINT IF EXISTS guests_id_last4,
  DROP COLUMN "id_type", DROP COLUMN "id_type_other", DROP COLUMN "id_number_enc", DROP COLUMN "id_last4";
