-- Undo of 20261231110000_drop_guest_consent. Apply it as a new migration. The column comes back empty: the times it held are gone.
alter table hms.guests add column if not exists consent_at timestamptz(6);
