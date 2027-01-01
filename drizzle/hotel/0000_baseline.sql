-- One hotel's own tables, in its own schema. __SCHEMA__ is the schema's name and __HOTEL_ID__ the hotel's id; both are put in by the

-- provisioner (src/server/provision.ts) and the migration runner, never by anything a person types after they were checked.

-- Written from the live database, then adjusted by hand.

create schema if not exists __SCHEMA__;

grant usage on schema __SCHEMA__ to hms_app;

set local check_function_bodies = off;

create or replace function __SCHEMA__.bills_issued_are_final()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare same_but_status boolean;
begin
  if old.status in ('issued', 'cancelled') then
    same_but_status :=
      (to_jsonb(new) - array['updated_at', 'status', 'gst_check', 'gst_difference', 'issue_note'])
        is not distinct from (to_jsonb(old) - array['updated_at', 'status', 'gst_check', 'gst_difference', 'issue_note']);
    if not same_but_status then
      raise exception 'An issued bill cannot be changed. Cancel it with a credit note.' using errcode = '23514';
    end if;
    if new.status is distinct from old.status then
      if not (old.status = 'issued' and new.status = 'cancelled') then
        raise exception 'An issued bill cannot be changed. Cancel it with a credit note.' using errcode = '23514';
      end if;
      if coalesce((select sum(total_paise) from __SCHEMA__.credit_notes where bill_id = old.id), 0)
         < (old.snapshot -> 'totals' ->> 'totalPaise')::integer then
        raise exception 'A bill is cancelled only when credit notes cover all of it.' using errcode = '23514';
      end if;
    end if;
  end if;
  return new;
end $function$
;

create or replace function __SCHEMA__.booking_status_frees_nights()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
begin
  if new.status is distinct from old.status then
    update __SCHEMA__.booking_nights set active = (new.status in ('booked', 'checked_in', 'checked_out')) where booking_id = new.id;
  end if;
  return new;
end $function$
;

create or replace function __SCHEMA__.credit_note_within_bill()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare billed integer; used integer;
begin
  select (snapshot -> 'totals' ->> 'totalPaise')::integer into billed from __SCHEMA__.bills where id = new.bill_id and status = 'issued';
  if billed is null then raise exception 'A credit note needs an issued bill.' using errcode = '23514'; end if;
  select coalesce(sum(total_paise), 0) into used from __SCHEMA__.credit_notes where bill_id = new.bill_id;
  if used + new.total_paise > billed then
    raise exception 'Credit notes cannot add up to more than the bill.' using errcode = '23514';
  end if;
  return new;
end $function$
;

create table __SCHEMA__.bills (
  "id" uuid not null,
  "hotel_id" uuid not null,
  "booking_id" uuid not null,
  "status" text default 'draft'::text not null,
  "gst_applied" boolean default true not null,
  "gst_removed_reason" text default ''::text not null,
  "gst_removed_by" uuid,
  "gst_removed_by_name" text default ''::text not null,
  "gst_removed_at" timestamp(6) with time zone,
  "created_by" uuid not null,
  "created_at" timestamp(6) with time zone default CURRENT_TIMESTAMP not null,
  "updated_at" timestamp(6) with time zone default CURRENT_TIMESTAMP not null,
  "fy" text,
  "gst_check" text,
  "gst_difference" jsonb,
  "issue_note" text default ''::text not null,
  "issued_at" timestamp(6) with time zone,
  "issued_by" uuid,
  "issued_by_name" text default ''::text not null,
  "issued_on_device" uuid,
  "number" text,
  "seq" integer,
  "series" text,
  "snapshot" jsonb
);

create table __SCHEMA__.booking_guests (
  "booking_id" uuid not null,
  "guest_id" uuid not null,
  "hotel_id" uuid not null,
  "is_main" boolean default false not null
);

create table __SCHEMA__.booking_nights (
  "booking_id" uuid not null,
  "night" date not null,
  "hotel_id" uuid not null,
  "room_id" uuid not null,
  "active" boolean default true not null,
  "price_paise" integer not null,
  "listed_price_paise" integer not null,
  "prices_include_gst" boolean not null,
  "gst_registered" boolean not null,
  "gst_rate_bp" integer not null,
  "deductions" jsonb default '[]'::jsonb not null
);

create table __SCHEMA__.booking_signatures (
  "id" uuid not null,
  "hotel_id" uuid not null,
  "booking_id" uuid not null,
  "storage_path" text not null,
  "mime" text not null,
  "bytes" integer not null,
  "consent_at" timestamp(6) with time zone not null,
  "signed_at" timestamp(6) with time zone not null,
  "created_by" uuid not null,
  "created_at" timestamp(6) with time zone default CURRENT_TIMESTAMP not null,
  "deleted_at" timestamp(6) with time zone,
  "erase_attempts" integer default 0 not null,
  "erase_error" text
);

create table __SCHEMA__.bookings (
  "id" uuid not null,
  "hotel_id" uuid not null,
  "status" text default 'booked'::text not null,
  "guest_name" text not null,
  "guest_phone" text not null,
  "guest_address" text default ''::text not null,
  "check_in" date not null,
  "check_out" date not null,
  "created_at" timestamp(6) with time zone default CURRENT_TIMESTAMP not null,
  "updated_at" timestamp(6) with time zone default CURRENT_TIMESTAMP not null,
  "charges" jsonb default '[]'::jsonb not null,
  "checked_in_at" timestamp(6) with time zone,
  "checked_out_at" timestamp(6) with time zone,
  "cancel_reason" text default ''::text not null
);

create table __SCHEMA__.credit_notes (
  "id" uuid not null,
  "hotel_id" uuid not null,
  "bill_id" uuid not null,
  "number" text not null,
  "fy" text not null,
  "seq" integer not null,
  "reason" text not null,
  "base_paise" integer not null,
  "cgst_paise" integer not null,
  "sgst_paise" integer not null,
  "total_paise" integer not null,
  "covers_all" boolean not null,
  "snapshot" jsonb not null,
  "issued_by" uuid not null,
  "issued_by_name" text not null,
  "issued_at" timestamp(6) with time zone default CURRENT_TIMESTAMP not null
);

create table __SCHEMA__.expense_categories (
  "id" uuid not null,
  "hotel_id" uuid not null,
  "name" text not null,
  "name_key" text not null,
  "hidden_at" timestamp(6) with time zone,
  "created_at" timestamp(6) with time zone default CURRENT_TIMESTAMP not null
);

create table __SCHEMA__.expenses (
  "id" uuid not null,
  "hotel_id" uuid not null,
  "category_id" uuid not null,
  "spent_on" date not null,
  "amount_paise" integer not null,
  "note" text default ''::text not null,
  "hidden_at" timestamp(6) with time zone,
  "created_by" uuid not null,
  "created_at" timestamp(6) with time zone default CURRENT_TIMESTAMP not null,
  "updated_at" timestamp(6) with time zone default CURRENT_TIMESTAMP not null
);

create table __SCHEMA__.guests (
  "id" uuid not null,
  "hotel_id" uuid not null,
  "name" text not null,
  "phone" text not null,
  "address" text default ''::text not null,
  "created_at" timestamp(6) with time zone default CURRENT_TIMESTAMP not null,
  "updated_at" timestamp(6) with time zone default CURRENT_TIMESTAMP not null,
  "address_abroad" text default ''::text not null,
  "arrival_port" text default ''::text not null,
  "arrived_india_on" text default ''::text not null,
  "date_of_birth" text default ''::text not null,
  "nationality" text default 'Indian'::text not null,
  "next_destination" text default ''::text not null,
  "passport_expiry" text default ''::text not null,
  "passport_issue_date" text default ''::text not null,
  "passport_issue_place" text default ''::text not null,
  "passport_no" text default ''::text not null,
  "purpose_of_visit" text default ''::text not null,
  "visa_expiry" text default ''::text not null,
  "visa_issue_date" text default ''::text not null,
  "visa_issue_place" text default ''::text not null,
  "visa_no" text default ''::text not null,
  "visa_type" text default ''::text not null,
  "id_last4" text default ''::text not null,
  "id_number_enc" text default ''::text not null,
  "id_type" text default ''::text not null,
  "id_type_other" text default ''::text not null
);

create table __SCHEMA__.id_photos (
  "id" uuid not null,
  "hotel_id" uuid not null,
  "guest_id" uuid not null,
  "slot" smallint not null,
  "storage_path" text not null,
  "mime" text not null,
  "bytes" integer not null,
  "created_by" uuid not null,
  "created_at" timestamp(6) with time zone default CURRENT_TIMESTAMP not null,
  "deleted_at" timestamp(6) with time zone,
  "erase_attempts" integer default 0 not null,
  "erase_error" text
);

create table __SCHEMA__.payments (
  "id" uuid not null,
  "hotel_id" uuid not null,
  "booking_id" uuid not null,
  "kind" text not null,
  "amount_paise" integer not null,
  "method" text not null,
  "paid_on" date not null,
  "note" text default ''::text not null,
  "reason" text default ''::text not null,
  "reverses_id" uuid,
  "recorded_by" uuid not null,
  "recorded_by_name" text not null,
  "device_time" timestamp(6) with time zone,
  "created_at" timestamp(6) with time zone default CURRENT_TIMESTAMP not null
);

create table __SCHEMA__.room_deductions (
  "id" uuid not null,
  "hotel_id" uuid not null,
  "room_id" uuid not null,
  "name" text not null,
  "kind" text not null,
  "value" integer not null,
  "created_at" timestamp(6) with time zone default CURRENT_TIMESTAMP not null
);

create table __SCHEMA__.room_status (
  "room_id" uuid not null,
  "hotel_id" uuid not null,
  "status" text not null,
  "note" text default ''::text not null,
  "repair_from" date,
  "repair_to" date,
  "changed_at" timestamp(6) with time zone not null,
  "changed_by" uuid not null
);

create table __SCHEMA__.room_types (
  "id" uuid not null,
  "hotel_id" uuid not null,
  "name" text not null,
  "name_key" text not null,
  "default_price_paise" integer,
  "hidden_at" timestamp(6) with time zone,
  "created_at" timestamp(6) with time zone default CURRENT_TIMESTAMP not null,
  "updated_at" timestamp(6) with time zone default CURRENT_TIMESTAMP not null
);

create table __SCHEMA__.rooms (
  "id" uuid not null,
  "hotel_id" uuid not null,
  "number" text not null,
  "number_key" text not null,
  "room_type_id" uuid not null,
  "price_paise" integer not null,
  "gst_bracket_id" uuid,
  "check_in_time" text,
  "check_out_time" text,
  "hidden_at" timestamp(6) with time zone,
  "created_at" timestamp(6) with time zone default CURRENT_TIMESTAMP not null,
  "updated_at" timestamp(6) with time zone default CURRENT_TIMESTAMP not null,
  "gst_rate_bp" integer not null
);

create table __SCHEMA__.sync_changes (
  "id" uuid not null,
  "hotel_id" uuid not null,
  "user_id" uuid not null,
  "device_id" uuid not null,
  "table_name" text not null,
  "record_id" text not null,
  "op" text not null,
  "payload" jsonb,
  "device_time" timestamp(6) with time zone not null,
  "sent_at" timestamp(6) with time zone not null,
  "received_at" timestamp(6) with time zone default CURRENT_TIMESTAMP not null,
  "status" text not null,
  "reason" text,
  "base" jsonb,
  "resolves" uuid,
  "conflicts" jsonb,
  "choices" jsonb,
  "review" text,
  "reviewed_by" uuid,
  "reviewed_at" timestamp(6) with time zone
);

alter table __SCHEMA__.bills add constraint "bills_pkey" PRIMARY KEY (id);

alter table __SCHEMA__.bills add constraint "bills_gst_check" CHECK (((gst_check IS NULL) OR (gst_check = ANY (ARRAY['ok'::text, 'differs'::text]))));

alter table __SCHEMA__.bills add constraint "bills_gst_removal" CHECK ((gst_applied OR ((gst_removed_by IS NOT NULL) AND (gst_removed_at IS NOT NULL)) OR (gst_removed_reason = ''::text)));

alter table __SCHEMA__.bills add constraint "bills_issued_has_number" CHECK (((status <> 'issued'::text) OR ((number IS NOT NULL) AND (series IS NOT NULL) AND (fy IS NOT NULL) AND (seq IS NOT NULL) AND (issued_at IS NOT NULL) AND (snapshot IS NOT NULL))));

alter table __SCHEMA__.bills add constraint "bills_number_shape" CHECK (((number IS NULL) OR ((length(number) <= 16) AND (number ~ '^[A-Z]{1,3}-[0-9]{4}-[0-9]{6}$'::text))));

alter table __SCHEMA__.bills add constraint "bills_status" CHECK ((status = ANY (ARRAY['draft'::text, 'issued'::text, 'void'::text, 'cancelled'::text])));

alter table __SCHEMA__.booking_guests add constraint "booking_guests_pkey" PRIMARY KEY (booking_id, guest_id);

alter table __SCHEMA__.booking_nights add constraint "booking_nights_pkey" PRIMARY KEY (booking_id, night);

alter table __SCHEMA__.booking_nights add constraint "booking_nights_money" CHECK ((((price_paise >= 0) AND (price_paise <= 1000000000)) AND ((listed_price_paise >= 0) AND (listed_price_paise <= 1000000000)) AND ((gst_rate_bp >= 0) AND (gst_rate_bp <= 10000))));

alter table __SCHEMA__.booking_signatures add constraint "booking_signatures_pkey" PRIMARY KEY (id);

alter table __SCHEMA__.booking_signatures add constraint "booking_signatures_size" CHECK (((bytes >= 1) AND (bytes <= 1048576)));

alter table __SCHEMA__.bookings add constraint "bookings_pkey" PRIMARY KEY (id);

alter table __SCHEMA__.bookings add constraint "bookings_dates" CHECK (((check_out > check_in) AND ((check_out - check_in) <= 366)));

alter table __SCHEMA__.bookings add constraint "bookings_status" CHECK ((status = ANY (ARRAY['booked'::text, 'checked_in'::text, 'checked_out'::text, 'cancelled'::text, 'no_show'::text])));

alter table __SCHEMA__.credit_notes add constraint "credit_notes_pkey" PRIMARY KEY (id);

alter table __SCHEMA__.credit_notes add constraint "credit_notes_amounts" CHECK (((base_paise >= 0) AND (cgst_paise >= 0) AND (sgst_paise >= 0) AND (total_paise > 0) AND (total_paise = ((base_paise + cgst_paise) + sgst_paise))));

alter table __SCHEMA__.credit_notes add constraint "credit_notes_number_shape" CHECK (((number ~ '^CN-[0-9]{4}-[0-9]{6}$'::text) AND (length(number) <= 16)));

alter table __SCHEMA__.credit_notes add constraint "credit_notes_reason" CHECK ((length(btrim(reason)) > 0));

alter table __SCHEMA__.expense_categories add constraint "expense_categories_pkey" PRIMARY KEY (id);

alter table __SCHEMA__.expense_categories add constraint "expense_categories_name" CHECK (((length(btrim(name)) >= 1) AND (length(btrim(name)) <= 60)));

alter table __SCHEMA__.expenses add constraint "expenses_pkey" PRIMARY KEY (id);

alter table __SCHEMA__.expenses add constraint "expenses_amount" CHECK (((amount_paise > 0) AND (amount_paise <= '100000000000'::bigint)));

alter table __SCHEMA__.expenses add constraint "expenses_note" CHECK ((length(note) <= 500));

alter table __SCHEMA__.guests add constraint "guests_pkey" PRIMARY KEY (id);

alter table __SCHEMA__.guests add constraint "guests_id_last4" CHECK ((length(id_last4) <= 4));

alter table __SCHEMA__.guests add constraint "guests_id_type" CHECK ((id_type = ANY (ARRAY[''::text, 'aadhaar'::text, 'driving_licence'::text, 'passport'::text, 'other'::text])));

alter table __SCHEMA__.guests add constraint "guests_id_type_other" CHECK (((id_type <> 'other'::text) OR (length(btrim(id_type_other)) > 0)));

alter table __SCHEMA__.guests add constraint "guests_text" CHECK ((((length(btrim(name)) >= 1) AND (length(btrim(name)) <= 120)) AND ((length(btrim(phone)) >= 1) AND (length(btrim(phone)) <= 30)) AND (length(address) <= 300)));

alter table __SCHEMA__.id_photos add constraint "id_photos_pkey" PRIMARY KEY (id);

alter table __SCHEMA__.id_photos add constraint "id_photos_size" CHECK (((bytes >= 1) AND (bytes <= 10485760)));

alter table __SCHEMA__.id_photos add constraint "id_photos_slot" CHECK ((slot = ANY (ARRAY[1, 2])));

alter table __SCHEMA__.payments add constraint "payments_pkey" PRIMARY KEY (id);

alter table __SCHEMA__.payments add constraint "payments_amount" CHECK (((amount_paise >= 1) AND (amount_paise <= 1000000000)));

alter table __SCHEMA__.payments add constraint "payments_kind" CHECK ((kind = ANY (ARRAY['payment'::text, 'refund'::text, 'reversal'::text])));

alter table __SCHEMA__.payments add constraint "payments_method" CHECK ((method = ANY (ARRAY['cash'::text, 'upi'::text, 'card'::text])));

alter table __SCHEMA__.payments add constraint "payments_reversal" CHECK (((kind = 'reversal'::text) = (reverses_id IS NOT NULL)));

alter table __SCHEMA__.room_deductions add constraint "room_deductions_pkey" PRIMARY KEY (id);

alter table __SCHEMA__.room_deductions add constraint "room_deductions_kind" CHECK ((((kind = 'percent'::text) AND ((value >= 0) AND (value <= 10000))) OR ((kind = 'fixed'::text) AND ((value >= 0) AND (value <= 1000000000)))));

alter table __SCHEMA__.room_status add constraint "room_status_pkey" PRIMARY KEY (room_id);

alter table __SCHEMA__.room_status add constraint "room_status_repair" CHECK ((((status = 'repair'::text) AND (repair_from IS NOT NULL) AND (repair_to IS NOT NULL) AND (repair_to > repair_from)) OR ((status <> 'repair'::text) AND (repair_from IS NULL) AND (repair_to IS NULL))));

alter table __SCHEMA__.room_status add constraint "room_status_status" CHECK ((status = ANY (ARRAY['clean'::text, 'dirty'::text, 'repair'::text])));

alter table __SCHEMA__.room_types add constraint "room_types_pkey" PRIMARY KEY (id);

alter table __SCHEMA__.room_types add constraint "room_types_price" CHECK (((default_price_paise IS NULL) OR ((default_price_paise >= 0) AND (default_price_paise <= 1000000000))));

alter table __SCHEMA__.rooms add constraint "rooms_pkey" PRIMARY KEY (id);

alter table __SCHEMA__.rooms add constraint "rooms_gst_rate" CHECK (((gst_rate_bp >= 0) AND (gst_rate_bp <= 10000)));

alter table __SCHEMA__.rooms add constraint "rooms_price" CHECK (((price_paise >= 0) AND (price_paise <= 1000000000)));

alter table __SCHEMA__.rooms add constraint "rooms_times" CHECK ((((check_in_time IS NULL) OR (check_in_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'::text)) AND ((check_out_time IS NULL) OR (check_out_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'::text))));

alter table __SCHEMA__.sync_changes add constraint "sync_changes_pkey" PRIMARY KEY (id);

alter table __SCHEMA__.sync_changes add constraint "sync_changes_op" CHECK ((op = ANY (ARRAY['put'::text, 'delete'::text])));

alter table __SCHEMA__.sync_changes add constraint "sync_changes_review" CHECK (((review IS NULL) OR ((status = 'held'::text) AND (review = ANY (ARRAY['approved'::text, 'discarded'::text])))));

alter table __SCHEMA__.sync_changes add constraint "sync_changes_status" CHECK ((status = ANY (ARRAY['applied'::text, 'rejected'::text, 'held'::text])));

alter table __SCHEMA__.bills add constraint "bills_own_hotel" check (hotel_id = '__HOTEL_ID__'::uuid);

alter table __SCHEMA__.booking_guests add constraint "booking_guests_own_hotel" check (hotel_id = '__HOTEL_ID__'::uuid);

alter table __SCHEMA__.booking_nights add constraint "booking_nights_own_hotel" check (hotel_id = '__HOTEL_ID__'::uuid);

alter table __SCHEMA__.booking_signatures add constraint "booking_signatures_own_hotel" check (hotel_id = '__HOTEL_ID__'::uuid);

alter table __SCHEMA__.bookings add constraint "bookings_own_hotel" check (hotel_id = '__HOTEL_ID__'::uuid);

alter table __SCHEMA__.credit_notes add constraint "credit_notes_own_hotel" check (hotel_id = '__HOTEL_ID__'::uuid);

alter table __SCHEMA__.expense_categories add constraint "expense_categories_own_hotel" check (hotel_id = '__HOTEL_ID__'::uuid);

alter table __SCHEMA__.expenses add constraint "expenses_own_hotel" check (hotel_id = '__HOTEL_ID__'::uuid);

alter table __SCHEMA__.guests add constraint "guests_own_hotel" check (hotel_id = '__HOTEL_ID__'::uuid);

alter table __SCHEMA__.id_photos add constraint "id_photos_own_hotel" check (hotel_id = '__HOTEL_ID__'::uuid);

alter table __SCHEMA__.payments add constraint "payments_own_hotel" check (hotel_id = '__HOTEL_ID__'::uuid);

alter table __SCHEMA__.room_deductions add constraint "room_deductions_own_hotel" check (hotel_id = '__HOTEL_ID__'::uuid);

alter table __SCHEMA__.room_status add constraint "room_status_own_hotel" check (hotel_id = '__HOTEL_ID__'::uuid);

alter table __SCHEMA__.room_types add constraint "room_types_own_hotel" check (hotel_id = '__HOTEL_ID__'::uuid);

alter table __SCHEMA__.rooms add constraint "rooms_own_hotel" check (hotel_id = '__HOTEL_ID__'::uuid);

alter table __SCHEMA__.sync_changes add constraint "sync_changes_own_hotel" check (hotel_id = '__HOTEL_ID__'::uuid);

CREATE INDEX bills_booking_id_idx ON __SCHEMA__.bills USING btree (booking_id);

CREATE UNIQUE INDEX bills_id_hotel_id_key ON __SCHEMA__.bills USING btree (id, hotel_id);

CREATE UNIQUE INDEX bills_number_key ON __SCHEMA__.bills USING btree (hotel_id, number) WHERE (number IS NOT NULL);

CREATE UNIQUE INDEX bills_one_active_per_booking ON __SCHEMA__.bills USING btree (booking_id) WHERE (status = ANY (ARRAY['draft'::text, 'issued'::text]));

CREATE UNIQUE INDEX bills_series_serial_key ON __SCHEMA__.bills USING btree (hotel_id, series, fy, seq) WHERE (number IS NOT NULL);

CREATE UNIQUE INDEX booking_guests_one_main ON __SCHEMA__.booking_guests USING btree (booking_id) WHERE is_main;

CREATE INDEX booking_nights_room_id_night_idx ON __SCHEMA__.booking_nights USING btree (room_id, night);

CREATE UNIQUE INDEX booking_nights_one_active_per_room ON __SCHEMA__.booking_nights USING btree (room_id, night) WHERE active;

CREATE INDEX booking_signatures_hotel_id_booking_id_idx ON __SCHEMA__.booking_signatures USING btree (hotel_id, booking_id);

CREATE UNIQUE INDEX booking_signatures_storage_path_key ON __SCHEMA__.booking_signatures USING btree (storage_path);

CREATE INDEX bookings_hotel_id_check_in_idx ON __SCHEMA__.bookings USING btree (hotel_id, check_in);

CREATE UNIQUE INDEX bookings_id_hotel_id_key ON __SCHEMA__.bookings USING btree (id, hotel_id);

CREATE INDEX credit_notes_bill_id_idx ON __SCHEMA__.credit_notes USING btree (bill_id);

CREATE UNIQUE INDEX credit_notes_hotel_id_fy_seq_key ON __SCHEMA__.credit_notes USING btree (hotel_id, fy, seq);

CREATE UNIQUE INDEX credit_notes_hotel_id_number_key ON __SCHEMA__.credit_notes USING btree (hotel_id, number);

CREATE UNIQUE INDEX expense_categories_hotel_id_name_key_key ON __SCHEMA__.expense_categories USING btree (hotel_id, name_key);

CREATE UNIQUE INDEX expense_categories_id_hotel_id_key ON __SCHEMA__.expense_categories USING btree (id, hotel_id);

CREATE INDEX expenses_hotel_id_spent_on_idx ON __SCHEMA__.expenses USING btree (hotel_id, spent_on);

CREATE INDEX guests_hotel_id_name_idx ON __SCHEMA__.guests USING btree (hotel_id, name);

CREATE UNIQUE INDEX guests_id_hotel_id_key ON __SCHEMA__.guests USING btree (id, hotel_id);

CREATE UNIQUE INDEX id_photos_one_per_slot ON __SCHEMA__.id_photos USING btree (guest_id, slot) WHERE (deleted_at IS NULL);

CREATE UNIQUE INDEX id_photos_storage_path_key ON __SCHEMA__.id_photos USING btree (storage_path);

CREATE INDEX payments_booking_id_idx ON __SCHEMA__.payments USING btree (booking_id);

CREATE UNIQUE INDEX payments_reverses_id_key ON __SCHEMA__.payments USING btree (reverses_id);

CREATE UNIQUE INDEX room_status_room_id_hotel_id_key ON __SCHEMA__.room_status USING btree (room_id, hotel_id);

CREATE UNIQUE INDEX room_types_hotel_id_name_key_key ON __SCHEMA__.room_types USING btree (hotel_id, name_key);

CREATE UNIQUE INDEX room_types_id_hotel_id_key ON __SCHEMA__.room_types USING btree (id, hotel_id);

CREATE UNIQUE INDEX rooms_hotel_id_number_key_key ON __SCHEMA__.rooms USING btree (hotel_id, number_key);

CREATE UNIQUE INDEX rooms_id_hotel_id_key ON __SCHEMA__.rooms USING btree (id, hotel_id);

CREATE INDEX sync_changes_hotel_id_received_at_idx ON __SCHEMA__.sync_changes USING btree (hotel_id, received_at);

alter table __SCHEMA__.bills add constraint "bills_booking_id_hotel_id_fkey" FOREIGN KEY (booking_id, hotel_id) REFERENCES __SCHEMA__.bookings(id, hotel_id) ON UPDATE CASCADE ON DELETE RESTRICT;

alter table __SCHEMA__.bills add constraint "bills_hotel_id_fkey" FOREIGN KEY (hotel_id) REFERENCES hms.hotels(id) ON UPDATE CASCADE ON DELETE RESTRICT;

alter table __SCHEMA__.booking_guests add constraint "booking_guests_booking_id_hotel_id_fkey" FOREIGN KEY (booking_id, hotel_id) REFERENCES __SCHEMA__.bookings(id, hotel_id) ON UPDATE CASCADE ON DELETE RESTRICT;

alter table __SCHEMA__.booking_guests add constraint "booking_guests_guest_id_hotel_id_fkey" FOREIGN KEY (guest_id, hotel_id) REFERENCES __SCHEMA__.guests(id, hotel_id) ON UPDATE CASCADE ON DELETE RESTRICT;

alter table __SCHEMA__.booking_nights add constraint "booking_nights_booking_id_hotel_id_fkey" FOREIGN KEY (booking_id, hotel_id) REFERENCES __SCHEMA__.bookings(id, hotel_id) ON UPDATE CASCADE ON DELETE RESTRICT;

alter table __SCHEMA__.booking_nights add constraint "booking_nights_room_id_hotel_id_fkey" FOREIGN KEY (room_id, hotel_id) REFERENCES __SCHEMA__.rooms(id, hotel_id) ON UPDATE CASCADE ON DELETE RESTRICT;

alter table __SCHEMA__.booking_signatures add constraint "booking_signatures_booking_id_hotel_id_fkey" FOREIGN KEY (booking_id, hotel_id) REFERENCES __SCHEMA__.bookings(id, hotel_id) ON UPDATE CASCADE ON DELETE RESTRICT;

alter table __SCHEMA__.booking_signatures add constraint "booking_signatures_hotel_id_fkey" FOREIGN KEY (hotel_id) REFERENCES hms.hotels(id) ON UPDATE CASCADE ON DELETE RESTRICT;

alter table __SCHEMA__.bookings add constraint "bookings_hotel_id_fkey" FOREIGN KEY (hotel_id) REFERENCES hms.hotels(id) ON UPDATE CASCADE ON DELETE RESTRICT;

alter table __SCHEMA__.credit_notes add constraint "credit_notes_bill_id_hotel_id_fkey" FOREIGN KEY (bill_id, hotel_id) REFERENCES __SCHEMA__.bills(id, hotel_id) ON UPDATE CASCADE ON DELETE RESTRICT;

alter table __SCHEMA__.credit_notes add constraint "credit_notes_hotel_id_fkey" FOREIGN KEY (hotel_id) REFERENCES hms.hotels(id) ON UPDATE CASCADE ON DELETE RESTRICT;

alter table __SCHEMA__.expense_categories add constraint "expense_categories_hotel_id_fkey" FOREIGN KEY (hotel_id) REFERENCES hms.hotels(id) ON UPDATE CASCADE ON DELETE RESTRICT;

alter table __SCHEMA__.expenses add constraint "expenses_category_id_hotel_id_fkey" FOREIGN KEY (category_id, hotel_id) REFERENCES __SCHEMA__.expense_categories(id, hotel_id) ON UPDATE CASCADE ON DELETE RESTRICT;

alter table __SCHEMA__.expenses add constraint "expenses_hotel_id_fkey" FOREIGN KEY (hotel_id) REFERENCES hms.hotels(id) ON UPDATE CASCADE ON DELETE RESTRICT;

alter table __SCHEMA__.guests add constraint "guests_hotel_id_fkey" FOREIGN KEY (hotel_id) REFERENCES hms.hotels(id) ON UPDATE CASCADE ON DELETE RESTRICT;

alter table __SCHEMA__.id_photos add constraint "id_photos_guest_id_hotel_id_fkey" FOREIGN KEY (guest_id, hotel_id) REFERENCES __SCHEMA__.guests(id, hotel_id) ON UPDATE CASCADE ON DELETE RESTRICT;

alter table __SCHEMA__.id_photos add constraint "id_photos_hotel_id_fkey" FOREIGN KEY (hotel_id) REFERENCES hms.hotels(id) ON UPDATE CASCADE ON DELETE RESTRICT;

alter table __SCHEMA__.payments add constraint "payments_booking_id_hotel_id_fkey" FOREIGN KEY (booking_id, hotel_id) REFERENCES __SCHEMA__.bookings(id, hotel_id) ON UPDATE CASCADE ON DELETE RESTRICT;

alter table __SCHEMA__.payments add constraint "payments_hotel_id_fkey" FOREIGN KEY (hotel_id) REFERENCES hms.hotels(id) ON UPDATE CASCADE ON DELETE RESTRICT;

alter table __SCHEMA__.room_deductions add constraint "room_deductions_hotel_id_fkey" FOREIGN KEY (hotel_id) REFERENCES hms.hotels(id) ON UPDATE CASCADE ON DELETE RESTRICT;

alter table __SCHEMA__.room_deductions add constraint "room_deductions_room_id_hotel_id_fkey" FOREIGN KEY (room_id, hotel_id) REFERENCES __SCHEMA__.rooms(id, hotel_id) ON UPDATE CASCADE ON DELETE RESTRICT;

alter table __SCHEMA__.room_status add constraint "room_status_hotel_id_fkey" FOREIGN KEY (hotel_id) REFERENCES hms.hotels(id) ON UPDATE CASCADE ON DELETE RESTRICT;

alter table __SCHEMA__.room_status add constraint "room_status_room_id_hotel_id_fkey" FOREIGN KEY (room_id, hotel_id) REFERENCES __SCHEMA__.rooms(id, hotel_id) ON UPDATE CASCADE ON DELETE RESTRICT;

alter table __SCHEMA__.room_types add constraint "room_types_hotel_id_fkey" FOREIGN KEY (hotel_id) REFERENCES hms.hotels(id) ON UPDATE CASCADE ON DELETE RESTRICT;

alter table __SCHEMA__.rooms add constraint "rooms_gst_bracket_id_fkey" FOREIGN KEY (gst_bracket_id) REFERENCES hms.gst_brackets(id) ON UPDATE CASCADE ON DELETE RESTRICT;

alter table __SCHEMA__.rooms add constraint "rooms_hotel_id_fkey" FOREIGN KEY (hotel_id) REFERENCES hms.hotels(id) ON UPDATE CASCADE ON DELETE RESTRICT;

alter table __SCHEMA__.rooms add constraint "rooms_room_type_id_hotel_id_fkey" FOREIGN KEY (room_type_id, hotel_id) REFERENCES __SCHEMA__.room_types(id, hotel_id) ON UPDATE CASCADE ON DELETE RESTRICT;

alter table __SCHEMA__.sync_changes add constraint "sync_changes_hotel_id_fkey" FOREIGN KEY (hotel_id) REFERENCES hms.hotels(id) ON UPDATE CASCADE ON DELETE RESTRICT;

alter table __SCHEMA__.sync_changes add constraint "sync_changes_reviewed_by_fkey" FOREIGN KEY (reviewed_by) REFERENCES hms.users(id) ON UPDATE CASCADE ON DELETE SET NULL;

alter table __SCHEMA__.sync_changes add constraint "sync_changes_user_id_fkey" FOREIGN KEY (user_id) REFERENCES hms.users(id) ON UPDATE CASCADE ON DELETE RESTRICT;

alter table __SCHEMA__.bills enable row level security;

alter table __SCHEMA__.booking_guests enable row level security;

alter table __SCHEMA__.booking_nights enable row level security;

alter table __SCHEMA__.booking_signatures enable row level security;

alter table __SCHEMA__.bookings enable row level security;

alter table __SCHEMA__.credit_notes enable row level security;

alter table __SCHEMA__.expense_categories enable row level security;

alter table __SCHEMA__.expenses enable row level security;

alter table __SCHEMA__.guests enable row level security;

alter table __SCHEMA__.id_photos enable row level security;

alter table __SCHEMA__.payments enable row level security;

alter table __SCHEMA__.room_deductions enable row level security;

alter table __SCHEMA__.room_status enable row level security;

alter table __SCHEMA__.room_types enable row level security;

alter table __SCHEMA__.rooms enable row level security;

alter table __SCHEMA__.sync_changes enable row level security;

create policy "bills_add" on __SCHEMA__.bills as permissive for insert to public with check (((hotel_id = ( SELECT hms.app_hotel_id() AS app_hotel_id)) AND ( SELECT hms.app_access_ok() AS app_access_ok) AND hms.app_has_permission('bill.create'::text)));

create policy "bills_change" on __SCHEMA__.bills as permissive for update to public using (((hotel_id = ( SELECT hms.app_hotel_id() AS app_hotel_id)) AND ( SELECT hms.app_access_ok() AS app_access_ok) AND hms.app_has_permission('bill.create'::text))) with check (((hotel_id = ( SELECT hms.app_hotel_id() AS app_hotel_id)) AND ( SELECT hms.app_access_ok() AS app_access_ok) AND hms.app_has_permission('bill.create'::text)));

create policy "bills_read" on __SCHEMA__.bills as permissive for select to public using (((hotel_id = ( SELECT hms.app_hotel_id() AS app_hotel_id)) AND ( SELECT hms.app_access_ok() AS app_access_ok)));

create policy "booking_guests_add" on __SCHEMA__.booking_guests as permissive for insert to public with check (((hotel_id = ( SELECT hms.app_hotel_id() AS app_hotel_id)) AND ( SELECT hms.app_access_ok() AS app_access_ok) AND hms.app_has_permission('guest.edit'::text)));

create policy "booking_guests_change" on __SCHEMA__.booking_guests as permissive for update to public using (((hotel_id = ( SELECT hms.app_hotel_id() AS app_hotel_id)) AND ( SELECT hms.app_access_ok() AS app_access_ok) AND hms.app_has_permission('guest.edit'::text))) with check (((hotel_id = ( SELECT hms.app_hotel_id() AS app_hotel_id)) AND ( SELECT hms.app_access_ok() AS app_access_ok) AND hms.app_has_permission('guest.edit'::text)));

create policy "booking_guests_read" on __SCHEMA__.booking_guests as permissive for select to public using (((hotel_id = ( SELECT hms.app_hotel_id() AS app_hotel_id)) AND ( SELECT hms.app_access_ok() AS app_access_ok)));

create policy "booking_guests_remove" on __SCHEMA__.booking_guests as permissive for delete to public using (((hotel_id = ( SELECT hms.app_hotel_id() AS app_hotel_id)) AND ( SELECT hms.app_access_ok() AS app_access_ok) AND hms.app_has_permission('guest.edit'::text)));

create policy "booking_nights_add" on __SCHEMA__.booking_nights as permissive for insert to public with check (((hotel_id = ( SELECT hms.app_hotel_id() AS app_hotel_id)) AND ( SELECT hms.app_access_ok() AS app_access_ok) AND hms.app_has_permission('booking.edit'::text)));

create policy "booking_nights_change" on __SCHEMA__.booking_nights as permissive for update to public using (((hotel_id = ( SELECT hms.app_hotel_id() AS app_hotel_id)) AND ( SELECT hms.app_access_ok() AS app_access_ok) AND hms.app_has_permission('booking.edit'::text))) with check (((hotel_id = ( SELECT hms.app_hotel_id() AS app_hotel_id)) AND ( SELECT hms.app_access_ok() AS app_access_ok) AND hms.app_has_permission('booking.edit'::text)));

create policy "booking_nights_read" on __SCHEMA__.booking_nights as permissive for select to public using (((hotel_id = ( SELECT hms.app_hotel_id() AS app_hotel_id)) AND ( SELECT hms.app_access_ok() AS app_access_ok)));

create policy "booking_nights_remove" on __SCHEMA__.booking_nights as permissive for delete to public using (((hotel_id = ( SELECT hms.app_hotel_id() AS app_hotel_id)) AND ( SELECT hms.app_access_ok() AS app_access_ok) AND hms.app_has_permission('booking.edit'::text)));

create policy "booking_signatures_add" on __SCHEMA__.booking_signatures as permissive for insert to public with check ((hms.app_can_access(hotel_id) AND hms.app_has_permission('booking.edit'::text)));

create policy "booking_signatures_read" on __SCHEMA__.booking_signatures as permissive for select to public using ((hms.app_can_access(hotel_id) AND (hms.app_has_permission('guest.edit'::text) OR hms.app_has_permission('guest.view_id'::text) OR hms.app_has_permission('booking.edit'::text))));

create policy "bookings_add" on __SCHEMA__.bookings as permissive for insert to public with check (((hotel_id = ( SELECT hms.app_hotel_id() AS app_hotel_id)) AND ( SELECT hms.app_access_ok() AS app_access_ok) AND hms.app_has_permission('booking.edit'::text)));

create policy "bookings_change" on __SCHEMA__.bookings as permissive for update to public using (((hotel_id = ( SELECT hms.app_hotel_id() AS app_hotel_id)) AND ( SELECT hms.app_access_ok() AS app_access_ok) AND hms.app_has_permission('booking.edit'::text))) with check (((hotel_id = ( SELECT hms.app_hotel_id() AS app_hotel_id)) AND ( SELECT hms.app_access_ok() AS app_access_ok) AND hms.app_has_permission('booking.edit'::text)));

create policy "bookings_read" on __SCHEMA__.bookings as permissive for select to public using (((hotel_id = ( SELECT hms.app_hotel_id() AS app_hotel_id)) AND ( SELECT hms.app_access_ok() AS app_access_ok)));

create policy "credit_notes_add" on __SCHEMA__.credit_notes as permissive for insert to public with check (((hotel_id = ( SELECT hms.app_hotel_id() AS app_hotel_id)) AND ( SELECT hms.app_access_ok() AS app_access_ok) AND hms.app_has_permission('bill.credit_note'::text)));

create policy "credit_notes_read" on __SCHEMA__.credit_notes as permissive for select to public using (((hotel_id = ( SELECT hms.app_hotel_id() AS app_hotel_id)) AND ( SELECT hms.app_access_ok() AS app_access_ok)));

create policy "expense_categories_add" on __SCHEMA__.expense_categories as permissive for insert to public with check ((hms.app_can_access(hotel_id) AND hms.app_has_permission('report.view'::text)));

create policy "expense_categories_change" on __SCHEMA__.expense_categories as permissive for update to public using ((hms.app_can_access(hotel_id) AND hms.app_has_permission('report.view'::text))) with check ((hms.app_can_access(hotel_id) AND hms.app_has_permission('report.view'::text)));

create policy "expense_categories_read" on __SCHEMA__.expense_categories as permissive for select to public using ((hms.app_can_access(hotel_id) AND hms.app_has_permission('report.view'::text)));

create policy "expenses_add" on __SCHEMA__.expenses as permissive for insert to public with check ((hms.app_can_access(hotel_id) AND hms.app_has_permission('report.view'::text)));

create policy "expenses_change" on __SCHEMA__.expenses as permissive for update to public using ((hms.app_can_access(hotel_id) AND hms.app_has_permission('report.view'::text))) with check ((hms.app_can_access(hotel_id) AND hms.app_has_permission('report.view'::text)));

create policy "expenses_read" on __SCHEMA__.expenses as permissive for select to public using ((hms.app_can_access(hotel_id) AND hms.app_has_permission('report.view'::text)));

create policy "guests_add" on __SCHEMA__.guests as permissive for insert to public with check (((hotel_id = ( SELECT hms.app_hotel_id() AS app_hotel_id)) AND ( SELECT hms.app_access_ok() AS app_access_ok) AND hms.app_has_permission('guest.edit'::text)));

create policy "guests_change" on __SCHEMA__.guests as permissive for update to public using (((hotel_id = ( SELECT hms.app_hotel_id() AS app_hotel_id)) AND ( SELECT hms.app_access_ok() AS app_access_ok) AND hms.app_has_permission('guest.edit'::text))) with check (((hotel_id = ( SELECT hms.app_hotel_id() AS app_hotel_id)) AND ( SELECT hms.app_access_ok() AS app_access_ok) AND hms.app_has_permission('guest.edit'::text)));

create policy "guests_read" on __SCHEMA__.guests as permissive for select to public using (((hotel_id = ( SELECT hms.app_hotel_id() AS app_hotel_id)) AND ( SELECT hms.app_access_ok() AS app_access_ok)));

create policy "id_photos_add" on __SCHEMA__.id_photos as permissive for insert to public with check (((hotel_id = ( SELECT hms.app_hotel_id() AS app_hotel_id)) AND ( SELECT hms.app_access_ok() AS app_access_ok) AND hms.app_has_permission('guest.edit'::text)));

create policy "id_photos_read" on __SCHEMA__.id_photos as permissive for select to public using (((hotel_id = ( SELECT hms.app_hotel_id() AS app_hotel_id)) AND ( SELECT hms.app_access_ok() AS app_access_ok) AND (hms.app_has_permission('guest.edit'::text) OR hms.app_has_permission('guest.view_id'::text))));

create policy "payments_add" on __SCHEMA__.payments as permissive for insert to public with check (((hotel_id = ( SELECT hms.app_hotel_id() AS app_hotel_id)) AND ( SELECT hms.app_access_ok() AS app_access_ok) AND (((kind = ANY (ARRAY['payment'::text, 'reversal'::text])) AND hms.app_has_permission('payment.record'::text)) OR ((kind = 'refund'::text) AND hms.app_has_permission('payment.refund'::text)))));

create policy "payments_read" on __SCHEMA__.payments as permissive for select to public using (((hotel_id = ( SELECT hms.app_hotel_id() AS app_hotel_id)) AND ( SELECT hms.app_access_ok() AS app_access_ok)));

create policy "room_deductions_add" on __SCHEMA__.room_deductions as permissive for insert to public with check (((hotel_id = ( SELECT hms.app_hotel_id() AS app_hotel_id)) AND ( SELECT hms.app_access_ok() AS app_access_ok) AND hms.app_has_permission('room.edit'::text)));

create policy "room_deductions_read" on __SCHEMA__.room_deductions as permissive for select to public using (((hotel_id = ( SELECT hms.app_hotel_id() AS app_hotel_id)) AND ( SELECT hms.app_access_ok() AS app_access_ok)));

create policy "room_deductions_remove" on __SCHEMA__.room_deductions as permissive for delete to public using (((hotel_id = ( SELECT hms.app_hotel_id() AS app_hotel_id)) AND ( SELECT hms.app_access_ok() AS app_access_ok) AND hms.app_has_permission('room.edit'::text)));

create policy "room_status_add" on __SCHEMA__.room_status as permissive for insert to public with check (((hotel_id = ( SELECT hms.app_hotel_id() AS app_hotel_id)) AND ( SELECT hms.app_access_ok() AS app_access_ok) AND (hms.app_has_permission('room.status'::text) OR hms.app_has_permission('booking.edit'::text))));

create policy "room_status_change" on __SCHEMA__.room_status as permissive for update to public using (((hotel_id = ( SELECT hms.app_hotel_id() AS app_hotel_id)) AND ( SELECT hms.app_access_ok() AS app_access_ok) AND (hms.app_has_permission('room.status'::text) OR hms.app_has_permission('booking.edit'::text)))) with check (((hotel_id = ( SELECT hms.app_hotel_id() AS app_hotel_id)) AND ( SELECT hms.app_access_ok() AS app_access_ok) AND (hms.app_has_permission('room.status'::text) OR hms.app_has_permission('booking.edit'::text))));

create policy "room_status_read" on __SCHEMA__.room_status as permissive for select to public using (((hotel_id = ( SELECT hms.app_hotel_id() AS app_hotel_id)) AND ( SELECT hms.app_access_ok() AS app_access_ok)));

create policy "room_types_add" on __SCHEMA__.room_types as permissive for insert to public with check (((hotel_id = ( SELECT hms.app_hotel_id() AS app_hotel_id)) AND ( SELECT hms.app_access_ok() AS app_access_ok) AND hms.app_has_permission('room.edit'::text)));

create policy "room_types_change" on __SCHEMA__.room_types as permissive for update to public using (((hotel_id = ( SELECT hms.app_hotel_id() AS app_hotel_id)) AND ( SELECT hms.app_access_ok() AS app_access_ok) AND hms.app_has_permission('room.edit'::text))) with check (((hotel_id = ( SELECT hms.app_hotel_id() AS app_hotel_id)) AND ( SELECT hms.app_access_ok() AS app_access_ok) AND hms.app_has_permission('room.edit'::text)));

create policy "room_types_read" on __SCHEMA__.room_types as permissive for select to public using (((hotel_id = ( SELECT hms.app_hotel_id() AS app_hotel_id)) AND ( SELECT hms.app_access_ok() AS app_access_ok)));

create policy "rooms_add" on __SCHEMA__.rooms as permissive for insert to public with check (((hotel_id = ( SELECT hms.app_hotel_id() AS app_hotel_id)) AND ( SELECT hms.app_access_ok() AS app_access_ok) AND hms.app_has_permission('room.edit'::text)));

create policy "rooms_change" on __SCHEMA__.rooms as permissive for update to public using (((hotel_id = ( SELECT hms.app_hotel_id() AS app_hotel_id)) AND ( SELECT hms.app_access_ok() AS app_access_ok) AND hms.app_has_permission('room.edit'::text))) with check (((hotel_id = ( SELECT hms.app_hotel_id() AS app_hotel_id)) AND ( SELECT hms.app_access_ok() AS app_access_ok) AND hms.app_has_permission('room.edit'::text)));

create policy "rooms_read" on __SCHEMA__.rooms as permissive for select to public using (((hotel_id = ( SELECT hms.app_hotel_id() AS app_hotel_id)) AND ( SELECT hms.app_access_ok() AS app_access_ok)));

create policy "sync_add" on __SCHEMA__.sync_changes as permissive for insert to public with check (((hotel_id = ( SELECT hms.app_hotel_id() AS app_hotel_id)) AND ( SELECT hms.app_access_ok() AS app_access_ok) AND (user_id = hms.app_user_id())));

create policy "sync_read" on __SCHEMA__.sync_changes as permissive for select to public using (((hotel_id = ( SELECT hms.app_hotel_id() AS app_hotel_id)) AND ( SELECT hms.app_access_ok() AS app_access_ok)));

create policy "sync_review" on __SCHEMA__.sync_changes as permissive for update to public using (((status = 'held'::text) AND (review IS NULL) AND ((hotel_id = ( SELECT hms.app_hotel_id() AS app_hotel_id)) AND ( SELECT hms.app_access_ok() AS app_access_ok)) AND ((hms.app_hotel_role() = 'owner'::hms.hotel_role) OR hms.app_is_super()))) with check (((status = 'held'::text) AND ((hms.app_hotel_role() = 'owner'::hms.hotel_role) OR hms.app_is_super())));

create trigger bills_issued_are_final BEFORE UPDATE ON __SCHEMA__.bills FOR EACH ROW EXECUTE FUNCTION __SCHEMA__.bills_issued_are_final();

create trigger bills_version_delete AFTER DELETE ON __SCHEMA__.bills REFERENCING OLD TABLE AS changed_rows FOR EACH STATEMENT EXECUTE FUNCTION hms.bump_hotel_version();

create trigger bills_version_insert AFTER INSERT ON __SCHEMA__.bills REFERENCING NEW TABLE AS changed_rows FOR EACH STATEMENT EXECUTE FUNCTION hms.bump_hotel_version();

create trigger bills_version_update AFTER UPDATE ON __SCHEMA__.bills REFERENCING NEW TABLE AS changed_rows FOR EACH STATEMENT EXECUTE FUNCTION hms.bump_hotel_version();

create trigger booking_guests_version_delete AFTER DELETE ON __SCHEMA__.booking_guests REFERENCING OLD TABLE AS changed_rows FOR EACH STATEMENT EXECUTE FUNCTION hms.bump_hotel_version();

create trigger booking_guests_version_insert AFTER INSERT ON __SCHEMA__.booking_guests REFERENCING NEW TABLE AS changed_rows FOR EACH STATEMENT EXECUTE FUNCTION hms.bump_hotel_version();

create trigger booking_guests_version_update AFTER UPDATE ON __SCHEMA__.booking_guests REFERENCING NEW TABLE AS changed_rows FOR EACH STATEMENT EXECUTE FUNCTION hms.bump_hotel_version();

create trigger booking_nights_version_delete AFTER DELETE ON __SCHEMA__.booking_nights REFERENCING OLD TABLE AS changed_rows FOR EACH STATEMENT EXECUTE FUNCTION hms.bump_hotel_version();

create trigger booking_nights_version_insert AFTER INSERT ON __SCHEMA__.booking_nights REFERENCING NEW TABLE AS changed_rows FOR EACH STATEMENT EXECUTE FUNCTION hms.bump_hotel_version();

create trigger booking_nights_version_update AFTER UPDATE ON __SCHEMA__.booking_nights REFERENCING NEW TABLE AS changed_rows FOR EACH STATEMENT EXECUTE FUNCTION hms.bump_hotel_version();

create trigger booking_signatures_version_insert AFTER INSERT ON __SCHEMA__.booking_signatures REFERENCING NEW TABLE AS changed_rows FOR EACH STATEMENT EXECUTE FUNCTION hms.bump_hotel_version();

create trigger booking_signatures_version_update AFTER UPDATE ON __SCHEMA__.booking_signatures REFERENCING NEW TABLE AS changed_rows FOR EACH STATEMENT EXECUTE FUNCTION hms.bump_hotel_version();

create trigger bookings_status_nights AFTER UPDATE OF status ON __SCHEMA__.bookings FOR EACH ROW EXECUTE FUNCTION __SCHEMA__.booking_status_frees_nights();

create trigger bookings_version_delete AFTER DELETE ON __SCHEMA__.bookings REFERENCING OLD TABLE AS changed_rows FOR EACH STATEMENT EXECUTE FUNCTION hms.bump_hotel_version();

create trigger bookings_version_insert AFTER INSERT ON __SCHEMA__.bookings REFERENCING NEW TABLE AS changed_rows FOR EACH STATEMENT EXECUTE FUNCTION hms.bump_hotel_version();

create trigger bookings_version_update AFTER UPDATE ON __SCHEMA__.bookings REFERENCING NEW TABLE AS changed_rows FOR EACH STATEMENT EXECUTE FUNCTION hms.bump_hotel_version();

create trigger credit_note_within_bill BEFORE INSERT ON __SCHEMA__.credit_notes FOR EACH ROW EXECUTE FUNCTION __SCHEMA__.credit_note_within_bill();

create trigger credit_notes_version_delete AFTER DELETE ON __SCHEMA__.credit_notes REFERENCING OLD TABLE AS changed_rows FOR EACH STATEMENT EXECUTE FUNCTION hms.bump_hotel_version();

create trigger credit_notes_version_insert AFTER INSERT ON __SCHEMA__.credit_notes REFERENCING NEW TABLE AS changed_rows FOR EACH STATEMENT EXECUTE FUNCTION hms.bump_hotel_version();

create trigger credit_notes_version_update AFTER UPDATE ON __SCHEMA__.credit_notes REFERENCING NEW TABLE AS changed_rows FOR EACH STATEMENT EXECUTE FUNCTION hms.bump_hotel_version();

create trigger guests_version_delete AFTER DELETE ON __SCHEMA__.guests REFERENCING OLD TABLE AS changed_rows FOR EACH STATEMENT EXECUTE FUNCTION hms.bump_hotel_version();

create trigger guests_version_insert AFTER INSERT ON __SCHEMA__.guests REFERENCING NEW TABLE AS changed_rows FOR EACH STATEMENT EXECUTE FUNCTION hms.bump_hotel_version();

create trigger guests_version_update AFTER UPDATE ON __SCHEMA__.guests REFERENCING NEW TABLE AS changed_rows FOR EACH STATEMENT EXECUTE FUNCTION hms.bump_hotel_version();

create trigger id_photos_version_delete AFTER DELETE ON __SCHEMA__.id_photos REFERENCING OLD TABLE AS changed_rows FOR EACH STATEMENT EXECUTE FUNCTION hms.bump_hotel_version();

create trigger id_photos_version_insert AFTER INSERT ON __SCHEMA__.id_photos REFERENCING NEW TABLE AS changed_rows FOR EACH STATEMENT EXECUTE FUNCTION hms.bump_hotel_version();

create trigger id_photos_version_update AFTER UPDATE ON __SCHEMA__.id_photos REFERENCING NEW TABLE AS changed_rows FOR EACH STATEMENT EXECUTE FUNCTION hms.bump_hotel_version();

create trigger payments_version_delete AFTER DELETE ON __SCHEMA__.payments REFERENCING OLD TABLE AS changed_rows FOR EACH STATEMENT EXECUTE FUNCTION hms.bump_hotel_version();

create trigger payments_version_insert AFTER INSERT ON __SCHEMA__.payments REFERENCING NEW TABLE AS changed_rows FOR EACH STATEMENT EXECUTE FUNCTION hms.bump_hotel_version();

create trigger payments_version_update AFTER UPDATE ON __SCHEMA__.payments REFERENCING NEW TABLE AS changed_rows FOR EACH STATEMENT EXECUTE FUNCTION hms.bump_hotel_version();

create trigger room_deductions_version_delete AFTER DELETE ON __SCHEMA__.room_deductions REFERENCING OLD TABLE AS changed_rows FOR EACH STATEMENT EXECUTE FUNCTION hms.bump_hotel_version();

create trigger room_deductions_version_insert AFTER INSERT ON __SCHEMA__.room_deductions REFERENCING NEW TABLE AS changed_rows FOR EACH STATEMENT EXECUTE FUNCTION hms.bump_hotel_version();

create trigger room_deductions_version_update AFTER UPDATE ON __SCHEMA__.room_deductions REFERENCING NEW TABLE AS changed_rows FOR EACH STATEMENT EXECUTE FUNCTION hms.bump_hotel_version();

create trigger room_status_version_delete AFTER DELETE ON __SCHEMA__.room_status REFERENCING OLD TABLE AS changed_rows FOR EACH STATEMENT EXECUTE FUNCTION hms.bump_hotel_version();

create trigger room_status_version_insert AFTER INSERT ON __SCHEMA__.room_status REFERENCING NEW TABLE AS changed_rows FOR EACH STATEMENT EXECUTE FUNCTION hms.bump_hotel_version();

create trigger room_status_version_update AFTER UPDATE ON __SCHEMA__.room_status REFERENCING NEW TABLE AS changed_rows FOR EACH STATEMENT EXECUTE FUNCTION hms.bump_hotel_version();

create trigger room_types_version_delete AFTER DELETE ON __SCHEMA__.room_types REFERENCING OLD TABLE AS changed_rows FOR EACH STATEMENT EXECUTE FUNCTION hms.bump_hotel_version();

create trigger room_types_version_insert AFTER INSERT ON __SCHEMA__.room_types REFERENCING NEW TABLE AS changed_rows FOR EACH STATEMENT EXECUTE FUNCTION hms.bump_hotel_version();

create trigger room_types_version_update AFTER UPDATE ON __SCHEMA__.room_types REFERENCING NEW TABLE AS changed_rows FOR EACH STATEMENT EXECUTE FUNCTION hms.bump_hotel_version();

create trigger rooms_rate_and_bracket BEFORE INSERT OR UPDATE OF gst_rate_bp, gst_bracket_id ON __SCHEMA__.rooms FOR EACH ROW EXECUTE FUNCTION hms.rooms_rate_and_bracket();

create trigger rooms_version_delete AFTER DELETE ON __SCHEMA__.rooms REFERENCING OLD TABLE AS changed_rows FOR EACH STATEMENT EXECUTE FUNCTION hms.bump_hotel_version();

create trigger rooms_version_insert AFTER INSERT ON __SCHEMA__.rooms REFERENCING NEW TABLE AS changed_rows FOR EACH STATEMENT EXECUTE FUNCTION hms.bump_hotel_version();

create trigger rooms_version_update AFTER UPDATE ON __SCHEMA__.rooms REFERENCING NEW TABLE AS changed_rows FOR EACH STATEMENT EXECUTE FUNCTION hms.bump_hotel_version();

grant insert, select on __SCHEMA__.bills to hms_app;

grant update ("fy", "gst_applied", "gst_check", "gst_difference", "gst_removed_at", "gst_removed_by", "gst_removed_by_name", "gst_removed_reason", "issue_note", "issued_at", "issued_by", "issued_by_name", "issued_on_device", "number", "seq", "series", "snapshot", "status", "updated_at") on __SCHEMA__.bills to hms_app;

grant insert, select, delete on __SCHEMA__.booking_guests to hms_app;

grant update ("is_main") on __SCHEMA__.booking_guests to hms_app;

grant insert, select, delete on __SCHEMA__.booking_nights to hms_app;

grant update ("active") on __SCHEMA__.booking_nights to hms_app;

grant insert, select on __SCHEMA__.booking_signatures to hms_app;

grant insert, select on __SCHEMA__.bookings to hms_app;

grant update ("cancel_reason", "charges", "check_in", "check_out", "checked_in_at", "checked_out_at", "guest_address", "guest_name", "guest_phone", "status", "updated_at") on __SCHEMA__.bookings to hms_app;

grant insert, select on __SCHEMA__.credit_notes to hms_app;

grant insert, select on __SCHEMA__.expense_categories to hms_app;

grant update ("hidden_at", "name", "name_key") on __SCHEMA__.expense_categories to hms_app;

grant insert, select on __SCHEMA__.expenses to hms_app;

grant update ("amount_paise", "category_id", "hidden_at", "note", "spent_on", "updated_at") on __SCHEMA__.expenses to hms_app;

grant insert, select on __SCHEMA__.guests to hms_app;

grant update ("address", "address_abroad", "arrival_port", "arrived_india_on", "date_of_birth", "id_last4", "id_number_enc", "id_type", "id_type_other", "name", "nationality", "next_destination", "passport_expiry", "passport_issue_date", "passport_issue_place", "passport_no", "phone", "purpose_of_visit", "updated_at", "visa_expiry", "visa_issue_date", "visa_issue_place", "visa_no", "visa_type") on __SCHEMA__.guests to hms_app;

grant insert, select on __SCHEMA__.id_photos to hms_app;

grant insert, select on __SCHEMA__.payments to hms_app;

grant insert, select, delete on __SCHEMA__.room_deductions to hms_app;

grant insert, select on __SCHEMA__.room_status to hms_app;

grant update ("changed_at", "changed_by", "note", "repair_from", "repair_to", "status") on __SCHEMA__.room_status to hms_app;

grant insert, select on __SCHEMA__.room_types to hms_app;

grant update ("default_price_paise", "hidden_at", "name", "name_key", "updated_at") on __SCHEMA__.room_types to hms_app;

grant insert, select on __SCHEMA__.rooms to hms_app;

grant update ("check_in_time", "check_out_time", "gst_bracket_id", "gst_rate_bp", "hidden_at", "number", "number_key", "price_paise", "room_type_id", "updated_at") on __SCHEMA__.rooms to hms_app;

grant insert, select on __SCHEMA__.sync_changes to hms_app;

grant update ("review", "reviewed_at", "reviewed_by") on __SCHEMA__.sync_changes to hms_app;
