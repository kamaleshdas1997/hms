-- The platform: everything of the `hms` schema except the tables of a hotel (see drizzle/hotel). Written from the live database, then adjusted by hand.

do $$ begin if not exists (select 1 from pg_roles where rolname = 'hms_app') then create role hms_app nologin; end if; end $$;

create schema if not exists hms;

grant usage on schema hms to hms_app;

set local check_function_bodies = off;

create type hms.hotel_role as enum ('owner', 'manager');

create type hms.hotel_status as enum ('active', 'suspended', 'provisioning');

create or replace function hms.allocate_bill_series(hotel uuid)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare n integer;
begin
  if not hms.app_can_access(hotel) then raise exception 'Not allowed.' using errcode = '42501'; end if;
  update hms.hotels set next_bill_series = next_bill_series + 1 where id = hotel returning next_bill_series - 1 into n;
  return hms.series_name(n);
end $function$
;

create or replace function hms.app_access_ok()
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select hms.app_hotel_role() is not null or hms.app_is_super() $function$
;

revoke all on function hms.app_access_ok() from public;

grant execute on function hms.app_access_ok() to hms_app;

grant execute on function hms.app_access_ok() to public;

create or replace function hms.app_can_access(hotel uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select hotel = hms.app_hotel_id()
    and (hms.app_hotel_role() is not null or hms.app_is_super()) $function$
;

revoke all on function hms.app_can_access(hotel uuid) from public;

grant execute on function hms.app_can_access(hotel uuid) to hms_app;

create or replace function hms.app_has_permission(wanted text)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select exists (select 1 from hms.role_permissions
    where hotel_id = hms.app_hotel_id() and role = hms.app_hotel_role()
      and permission = wanted) $function$
;

revoke all on function hms.app_has_permission(wanted text) from public;

grant execute on function hms.app_has_permission(wanted text) to hms_app;

create or replace function hms.app_hotel_id()
 RETURNS uuid
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$ select nullif(current_setting('app.hotel_id', true), '')::uuid $function$
;

revoke all on function hms.app_hotel_id() from public;

grant execute on function hms.app_hotel_id() to hms_app;

create or replace function hms.app_hotel_role()
 RETURNS hms.hotel_role
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select coalesce(
    (select m.role from hms.hotel_members m
       join hms.users u on u.id = m.user_id
       join hms.hotels h on h.id = m.hotel_id
     where m.hotel_id = hms.app_hotel_id() and m.user_id = hms.app_user_id()
       and m.removed_at is null and h.deleted_at is null and h.status = 'active'
       and not u.must_change_password),
    (select 'owner'::hms.hotel_role from hms.hotels h
     where h.id = hms.app_hotel_id() and h.deleted_at is null
       and current_setting('app.support', true) = 'on' and hms.app_is_super())) $function$
;

revoke all on function hms.app_hotel_role() from public;

grant execute on function hms.app_hotel_role() to hms_app;

create or replace function hms.app_is_super()
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select exists (select 1 from hms.users
    where id = hms.app_user_id() and is_super_user and not must_change_password) $function$
;

revoke all on function hms.app_is_super() from public;

grant execute on function hms.app_is_super() to hms_app;

create or replace function hms.app_user_id()
 RETURNS uuid
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$ select nullif(current_setting('app.user_id', true), '')::uuid $function$
;

revoke all on function hms.app_user_id() from public;

grant execute on function hms.app_user_id() to hms_app;

create or replace function hms.app_works_in_current_hotel(person uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select hms.app_can_access(hms.app_hotel_id()) and exists (
    select 1 from hms.hotel_members
    where hotel_id = hms.app_hotel_id() and user_id = person) $function$
;

revoke all on function hms.app_works_in_current_hotel(person uuid) from public;

grant execute on function hms.app_works_in_current_hotel(person uuid) to hms_app;

create or replace function hms.audit_mark_support()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
begin
  new.support := coalesce(current_setting('app.support', true) = 'on', false);
  return new;
end $function$
;

create or replace function hms.auth_find_user_id(login_email text)
 RETURNS uuid
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select id from hms.users where email = lower(login_email) $function$
;

revoke all on function hms.auth_find_user_id(login_email text) from public;

grant execute on function hms.auth_find_user_id(login_email text) to hms_app;

create or replace function hms.auth_mfa_locked(person uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select (select count(*) from hms.audit_log
          where action = 'mfa.failed' and entity_id = person::text
            and created_at > now() - make_interval(mins => (select lockout_minutes from hms.security_settings limit 1)))
         >= (select max_failed_logins from hms.security_settings limit 1) $function$
;

revoke all on function hms.auth_mfa_locked(person uuid) from public;

grant execute on function hms.auth_mfa_locked(person uuid) to hms_app;

grant execute on function hms.auth_mfa_locked(person uuid) to public;

create or replace function hms.auth_password_attempt(event jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  person uuid := (event ->> 'user_id')::uuid;
  password_was_right boolean := coalesce((event ->> 'valid')::boolean, false);
  settings hms.security_settings;
  attempt hms.login_attempts;
  current_hash text;
  window_length interval;
begin
  select * into settings from hms.security_settings limit 1;
  window_length := make_interval(mins => settings.lockout_minutes);
  select encrypted_password into current_hash from auth.users where id = person;

  insert into hms.login_attempts (user_id) values (person) on conflict (user_id) do nothing;
  select * into attempt from hms.login_attempts where user_id = person for update;

  if attempt.locked_until is not null then
    if attempt.locked_until > now() and attempt.locked_password_hash is not distinct from current_hash then
      return jsonb_build_object(
        'decision', 'reject',
        'message', format(
          'Too many wrong passwords. Try again in %s minutes, or reset your password.',
          greatest(1, ceil(extract(epoch from attempt.locked_until - now()) / 60)::int)));
    end if;
    attempt.failed_count := 0;
    attempt.last_failed_at := null;
    update hms.login_attempts
      set failed_count = 0, last_failed_at = null, locked_until = null, locked_password_hash = null
      where user_id = person;
  end if;

  if password_was_right then
    update hms.login_attempts
      set failed_count = 0, last_failed_at = null
      where user_id = person;
    return jsonb_build_object('decision', 'continue');
  end if;

  if attempt.last_failed_at < now() - window_length then
    attempt.failed_count := 0;
  end if;
  attempt.failed_count := attempt.failed_count + 1;

  if attempt.failed_count >= settings.max_failed_logins then
    update hms.login_attempts
      set failed_count = attempt.failed_count, last_failed_at = now(),
          locked_until = now() + window_length, locked_password_hash = current_hash
      where user_id = person;
    return jsonb_build_object(
      'decision', 'reject',
      'message', format(
        'Too many wrong passwords. Try again in %s minutes, or reset your password.',
        settings.lockout_minutes));
  end if;

  update hms.login_attempts
    set failed_count = attempt.failed_count, last_failed_at = now()
    where user_id = person;
  return jsonb_build_object('decision', 'continue');
end $function$
;

revoke all on function hms.auth_password_attempt(event jsonb) from public;

grant execute on function hms.auth_password_attempt(event jsonb) to supabase_auth_admin;

create or replace function hms.auth_use_session(session uuid, person uuid, idle_minutes integer)
 RETURNS TABLE(hotel_id uuid, name text, email text, is_super_user boolean, must_change_password boolean)
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
  update hms.sessions s set last_seen_at = now()
  from hms.users u
  where s.id = session and s.user_id = person and u.id = person
    and s.last_seen_at > now() - make_interval(mins => idle_minutes)
  returning s.hotel_id, u.name, u.email, u.is_super_user, u.must_change_password $function$
;

revoke all on function hms.auth_use_session(session uuid, person uuid, idle_minutes integer) from public;

grant execute on function hms.auth_use_session(session uuid, person uuid, idle_minutes integer) to hms_app;

create or replace function hms.bump_hotel_version()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  insert into hms.hotel_data_versions (hotel_id, version)
    select distinct hotel_id, 1 from changed_rows
  on conflict (hotel_id) do update set version = hms.hotel_data_versions.version + 1, updated_at = now();
  return null;
end $function$
;

create or replace function hms.bump_hotel_version_self()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  insert into hms.hotel_data_versions (hotel_id, version)
    select distinct id, 1 from changed_rows
  on conflict (hotel_id) do update set version = hms.hotel_data_versions.version + 1, updated_at = now();
  return null;
end $function$
;

create or replace function hms.device_access_ended(device uuid, secret text)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select exists (select 1 from hms.device_owner(device, secret) o where not o.removed)
     and not exists (
       select 1 from hms.devices d
       join hms.hotel_members m on m.hotel_id = d.hotel_id and m.user_id = d.user_id and m.removed_at is null
       join hms.hotels h on h.id = d.hotel_id and h.deleted_at is null and h.status = 'active'
       where d.id = device and d.secret_hash = secret) $function$
;

revoke all on function hms.device_access_ended(device uuid, secret text) from public;

grant execute on function hms.device_access_ended(device uuid, secret text) to hms_app;

create or replace function hms.device_hold_change(device uuid, secret text, change uuid, change_table text, change_record text, change_op text, change_payload jsonb, change_time timestamp with time zone, change_sent timestamp with time zone, why text, only_if_ended boolean)
 returns boolean
 language plpgsql
 security definer
 set search_path to ''
as $function$
declare owner_row record; hotel_schema text; seen boolean;
begin
  select * into owner_row from hms.device_owner(device, secret);
  if not found or owner_row.removed then return false; end if;
  if only_if_ended and not hms.device_access_ended(device, secret) then return false; end if;
  -- The change is kept in the schema of the device's own hotel.
  hotel_schema := hms.hotel_schema(owner_row.hotel_id);
  if hotel_schema is null then return false; end if;
  execute format('select exists (select 1 from %I.sync_changes where id = $1)', hotel_schema) into seen using change;
  if seen then return true; end if;
  execute format('insert into %I.sync_changes (id, hotel_id, user_id, device_id, table_name, record_id, op, payload, device_time, sent_at, status, reason) values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, ''held'', $11)', hotel_schema)
    using change, owner_row.hotel_id, owner_row.user_id, device, change_table, change_record, change_op, change_payload, change_time, change_sent, why;
  insert into hms.audit_log (id, hotel_id, actor_user_id, action, entity_type, entity_id, after)
  values (gen_random_uuid(), owner_row.hotel_id, owner_row.user_id, 'sync.held', change_table, change_record,
          jsonb_build_object('changeId', change, 'deviceId', device, 'reason', why));
  return true;
end $function$
;

revoke all on function hms.device_hold_change(device uuid, secret text, change uuid, change_table text, change_record text, change_op text, change_payload jsonb, change_time timestamp with time zone, change_sent timestamp with time zone, why text, only_if_ended boolean) from public;

grant execute on function hms.device_hold_change(device uuid, secret text, change uuid, change_table text, change_record text, change_op text, change_payload jsonb, change_time timestamp with time zone, change_sent timestamp with time zone, why text, only_if_ended boolean) to hms_app;

create or replace function hms.device_owner(device uuid, secret text)
 RETURNS TABLE(hotel_id uuid, user_id uuid, removed boolean)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select d.hotel_id, d.user_id, d.removed_at is not null
  from hms.devices d where d.id = device and d.secret_hash = secret $function$
;

revoke all on function hms.device_owner(device uuid, secret text) from public;

grant execute on function hms.device_owner(device uuid, secret text) to hms_app;

create or replace function hms.gst_bracket_rate(bracket uuid)
 RETURNS integer
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  select r.rate_bp from hms.gst_rates r where r.bracket_id = bracket
  order by (r.effective_from <= (now() at time zone 'Asia/Kolkata')::date) desc,
           case when r.effective_from <= (now() at time zone 'Asia/Kolkata')::date then r.effective_from end desc,
           r.effective_from
  limit 1
$function$
;

create or replace function hms.hotels_guard_status()
 returns trigger
 language plpgsql
as $function$
begin
  if new.schema_name is distinct from old.schema_name then
    raise exception 'A hotel keeps its schema for good.' using errcode = '23514';
  end if;
  if new.status is distinct from old.status then
    -- A hotel that is being set up opens when its schema has been made: the record of that is written by the provisioner alone.
    if old.status = 'provisioning' and new.status = 'active'
       and exists (select 1 from hms.schema_migrations m where m.schema_name = new.schema_name) then
      return new;
    end if;
    if old.status = 'provisioning' or new.status = 'provisioning' then
      raise exception 'A hotel that is being set up opens only when its schema has been made.' using errcode = '42501';
    end if;
    if not hms.app_is_super() then
      raise exception 'Only the super user can suspend or open a hotel.' using errcode = '42501';
    end if;
  end if;
  return new;
end $function$
;

create or replace function hms.rate_limit_take(caller text, max_requests integer, window_secs integer, at timestamp with time zone DEFAULT now())
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  started timestamptz := to_timestamp(floor(extract(epoch from at) / window_secs) * window_secs);
  seen int;
begin
  if max_requests < 1 or window_secs < 1 then raise exception 'rate limit needs positive numbers'; end if;
  insert into hms.rate_limits as r (key, window_start, count) values (caller, started, 1)
    on conflict (key, window_start) do update set count = r.count + 1
    returning count into seen;
  -- Old windows are erased now and then, by whichever request comes along.
  if random() < 0.02 then delete from hms.rate_limits where window_start < at - interval '1 day'; end if;
  if seen <= max_requests then return 0; end if;
  return greatest(1, ceil(extract(epoch from (started + make_interval(secs => window_secs) - at)))::int);
end $function$
;

revoke all on function hms.rate_limit_take(caller text, max_requests integer, window_secs integer, at timestamp with time zone) from public;

grant execute on function hms.rate_limit_take(caller text, max_requests integer, window_secs integer, at timestamp with time zone) to hms_app;

create or replace function hms.rooms_rate_and_bracket()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
begin
  if (tg_op = 'INSERT' and new.gst_rate_bp is null)
     or (tg_op = 'UPDATE' and new.gst_bracket_id is distinct from old.gst_bracket_id and new.gst_rate_bp = old.gst_rate_bp) then
    new.gst_rate_bp := hms.gst_bracket_rate(new.gst_bracket_id);
  elsif tg_op = 'INSERT' or new.gst_rate_bp <> old.gst_rate_bp then
    new.gst_bracket_id := (select b.id from hms.gst_brackets b
      where b.retired_at is null and hms.gst_bracket_rate(b.id) = new.gst_rate_bp order by b.created_at, b.id limit 1);
  end if;
  return new;
end $function$
;

create or replace function hms.series_name(n integer)
 RETURNS text
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO ''
AS $function$
declare s text := ''; m integer := n;
begin
  if n < 1 or n > 18278 then raise exception 'This hotel has used all its bill series.'; end if;
  while m > 0 loop
    m := m - 1;
    s := chr(65 + (m % 26)) || s;
    m := m / 26;
  end loop;
  return s;
end $function$
;

create table hms.app_settings (
  "id" boolean default true not null,
  "name" text default 'Hotel management'::text not null,
  "email" text,
  "gstin" text,
  "address" text,
  "phone" text,
  "logo" text,
  "updated_by" uuid,
  "updated_at" timestamp(6) with time zone default CURRENT_TIMESTAMP not null
);

create table hms.audit_log (
  "id" uuid not null,
  "hotel_id" uuid,
  "actor_user_id" uuid,
  "action" text not null,
  "entity_type" text not null,
  "entity_id" text,
  "before" jsonb,
  "after" jsonb,
  "created_at" timestamp(6) with time zone default CURRENT_TIMESTAMP not null,
  "support" boolean default false not null
);

create table hms.default_role_permissions (
  "role" hms.hotel_role not null,
  "permission" text not null
);

create table hms.devices (
  "id" uuid not null,
  "hotel_id" uuid not null,
  "user_id" uuid not null,
  "name" text not null,
  "secret_hash" text not null,
  "registered_at" timestamp(6) with time zone default CURRENT_TIMESTAMP not null,
  "last_seen_at" timestamp(6) with time zone default CURRENT_TIMESTAMP not null,
  "removed_at" timestamp(6) with time zone,
  "removed_by" uuid,
  "bill_series" text
);

create table hms.gst_brackets (
  "id" uuid not null,
  "name" text not null,
  "retired_at" timestamp(6) with time zone,
  "created_at" timestamp(6) with time zone default CURRENT_TIMESTAMP not null
);

create table hms.gst_rates (
  "id" uuid not null,
  "bracket_id" uuid not null,
  "rate_bp" integer not null,
  "effective_from" date not null,
  "created_at" timestamp(6) with time zone default CURRENT_TIMESTAMP not null
);

create table hms.gst_rule (
  "id" boolean default true not null,
  "threshold_paise" bigint not null,
  "below_bracket_id" uuid not null,
  "above_bracket_id" uuid not null,
  "updated_at" timestamp(6) with time zone default CURRENT_TIMESTAMP not null
);

create table hms.hotel_data_versions (
  "hotel_id" uuid not null,
  "version" bigint default 0 not null,
  "updated_at" timestamp(6) with time zone default CURRENT_TIMESTAMP not null
);

create table hms.hotel_members (
  "hotel_id" uuid not null,
  "user_id" uuid not null,
  "role" hms.hotel_role not null,
  "created_at" timestamp(6) with time zone default CURRENT_TIMESTAMP not null,
  "removed_at" timestamp(6) with time zone
);

create table hms.hotel_storage (
  "hotel_id" uuid not null,
  "provider" text default 'supabase'::text not null,
  "google_email" text,
  "folder_id" text,
  "refresh_token_enc" text,
  "connected_at" timestamp(6) with time zone,
  "connected_by" uuid,
  "updated_by" uuid,
  "updated_at" timestamp(6) with time zone default CURRENT_TIMESTAMP not null
);

create table hms.hotels (
  "id" uuid not null,
  "name" text not null,
  "time_zone" text default 'Asia/Kolkata'::text not null,
  "status" hms.hotel_status default 'active'::hms.hotel_status not null,
  "created_at" timestamp(6) with time zone default CURRENT_TIMESTAMP not null,
  "deleted_at" timestamp(6) with time zone,
  "address" text,
  "state" text,
  "gstin" text,
  "website" text,
  "contact_email" text,
  "currency" text default 'INR'::text not null,
  "check_in_time" text default '14:00'::text not null,
  "check_out_time" text default '11:00'::text not null,
  "gst_registered" boolean default false not null,
  "prices_include_gst" boolean default false not null,
  "next_bill_series" integer default 1 not null,
  "schema_name" text not null
);

create table hms.invoices (
  "id" uuid not null,
  "hotel_id" uuid not null,
  "plan_code" text not null,
  "period_start" date not null,
  "period_end" date not null,
  "amount_paise" integer not null,
  "status" text default 'due'::text not null,
  "paid_on" date,
  "paid_note" text default ''::text not null,
  "gateway" text,
  "gateway_ref" text,
  "created_by" uuid not null,
  "created_at" timestamp(6) with time zone default CURRENT_TIMESTAMP not null,
  "updated_at" timestamp(6) with time zone default CURRENT_TIMESTAMP not null
);

create table hms.login_attempts (
  "user_id" uuid not null,
  "failed_count" integer default 0 not null,
  "last_failed_at" timestamp(6) with time zone,
  "locked_until" timestamp(6) with time zone,
  "locked_password_hash" text
);

create table hms.mfa_recovery_codes (
  "id" uuid not null,
  "user_id" uuid not null,
  "code_hash" text not null,
  "used_at" timestamp(6) with time zone,
  "created_at" timestamp(6) with time zone default CURRENT_TIMESTAMP not null
);

create table hms.permissions (
  "code" text not null
);

create table hms.plans (
  "code" text not null,
  "name" text not null,
  "price_paise" integer,
  "trial_days" integer,
  "room_limit" integer,
  "staff_limit" integer,
  "report_months" integer,
  "sort_order" integer not null,
  "features" text[] default ARRAY[]::text[] not null,
  "grace_days" integer default 7 not null
);

create table hms.rate_limits (
  "key" text not null,
  "window_start" timestamp(6) with time zone not null,
  "count" integer default 0 not null
);

create table hms.retention_settings (
  "id" boolean default true not null,
  "photo_retention_days" integer,
  "updated_by" uuid,
  "updated_at" timestamp(6) with time zone default CURRENT_TIMESTAMP not null
);

create table hms.role_permissions (
  "hotel_id" uuid not null,
  "role" hms.hotel_role not null,
  "permission" text not null
);

create table hms.security_settings (
  "id" boolean default true not null,
  "max_failed_logins" integer default 5 not null,
  "lockout_minutes" integer default 15 not null
);

create table hms.sessions (
  "id" uuid not null,
  "user_id" uuid not null,
  "hotel_id" uuid,
  "created_at" timestamp(6) with time zone default CURRENT_TIMESTAMP not null,
  "last_seen_at" timestamp(6) with time zone default CURRENT_TIMESTAMP not null,
  "support_reason" text,
  "support_started_at" timestamp(6) with time zone
);

create table hms.subscription_changes (
  "id" uuid not null,
  "hotel_id" uuid not null,
  "plan_code" text not null,
  "starts_on" date not null,
  "ends_on" date,
  "terms" jsonb not null,
  "note" text default ''::text not null,
  "changed_by" uuid not null,
  "changed_at" timestamp(6) with time zone default CURRENT_TIMESTAMP not null
);

create table hms.subscriptions (
  "hotel_id" uuid not null,
  "plan_code" text not null,
  "started_at" timestamp(6) with time zone default CURRENT_TIMESTAMP not null,
  "trial_ends_at" timestamp(6) with time zone,
  "ends_at" timestamp(6) with time zone,
  "price_override_paise" integer,
  "report_months_override" integer,
  "room_limit_override" integer,
  "staff_limit_override" integer
);

create table hms.users (
  "id" uuid not null,
  "email" text not null,
  "name" text not null,
  "is_super_user" boolean default false not null,
  "must_change_password" boolean default true not null,
  "created_at" timestamp(6) with time zone default CURRENT_TIMESTAMP not null
);

alter table hms.app_settings add constraint "app_settings_pkey" PRIMARY KEY (id);

alter table hms.app_settings add constraint "app_settings_gstin" CHECK (((gstin IS NULL) OR (gstin ~ '^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$'::text)));

alter table hms.app_settings add constraint "app_settings_logo" CHECK (((logo IS NULL) OR ((length(logo) <= 200000) AND (logo ~ '^data:image/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$'::text))));

alter table hms.app_settings add constraint "app_settings_name" CHECK (((length(btrim(name)) >= 1) AND (length(btrim(name)) <= 80)));

alter table hms.app_settings add constraint "app_settings_one_row" CHECK (id);

alter table hms.audit_log add constraint "audit_log_pkey" PRIMARY KEY (id);

alter table hms.default_role_permissions add constraint "default_role_permissions_pkey" PRIMARY KEY (role, permission);

alter table hms.default_role_permissions add constraint "reports_are_owner_only" CHECK (((role = 'owner'::hms.hotel_role) OR (permission <> 'report.view'::text)));

alter table hms.devices add constraint "devices_pkey" PRIMARY KEY (id);

alter table hms.gst_brackets add constraint "gst_brackets_pkey" PRIMARY KEY (id);

alter table hms.gst_rates add constraint "gst_rates_pkey" PRIMARY KEY (id);

alter table hms.gst_rates add constraint "gst_rates_range" CHECK (((rate_bp >= 0) AND (rate_bp <= 10000)));

alter table hms.gst_rule add constraint "gst_rule_pkey" PRIMARY KEY (id);

alter table hms.gst_rule add constraint "gst_rule_single" CHECK (id);

alter table hms.gst_rule add constraint "gst_rule_threshold" CHECK ((threshold_paise >= 0));

alter table hms.hotel_data_versions add constraint "hotel_data_versions_pkey" PRIMARY KEY (hotel_id);

alter table hms.hotel_members add constraint "hotel_members_pkey" PRIMARY KEY (hotel_id, user_id);

alter table hms.hotel_storage add constraint "hotel_storage_pkey" PRIMARY KEY (hotel_id);

alter table hms.hotel_storage add constraint "hotel_storage_connection" CHECK ((((folder_id IS NULL) AND (refresh_token_enc IS NULL) AND (google_email IS NULL) AND (connected_at IS NULL)) OR ((folder_id IS NOT NULL) AND (refresh_token_enc IS NOT NULL) AND (google_email IS NOT NULL) AND (connected_at IS NOT NULL))));

alter table hms.hotel_storage add constraint "hotel_storage_provider" CHECK ((provider = ANY (ARRAY['supabase'::text, 'google_drive'::text])));

alter table hms.hotels add constraint "hotels_pkey" PRIMARY KEY (id);

alter table hms.hotels add constraint "hotels_schema_name_key" UNIQUE (schema_name);

-- The same rules as src/shared/schema-name.ts: lowercase, a letter first, 3 to 40 characters, nothing the system keeps.
alter table hms.hotels add constraint "hotels_schema_name_format" CHECK (schema_name ~ '^[a-z][a-z0-9_]{2,39}$' and schema_name !~ '^(pg_|hms_)' and schema_name <> all (array['hms','public','auth','storage','extensions','graphql','graphql_public','realtime','vault','net','cron','pgsodium','pgsodium_masks','supabase_functions','supabase_migrations','information_schema','pg_catalog','pg_toast','postgres','template','template0','template1','pgbouncer','pooler','analytics','_analytics','_realtime','drizzle','prisma','test','temp']));

alter table hms.hotels add constraint "hotels_currency" CHECK ((currency ~ '^[A-Z]{3}$'::text));

alter table hms.hotels add constraint "hotels_gstin_format" CHECK (((gstin IS NULL) OR (gstin ~ '^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$'::text)));

alter table hms.hotels add constraint "hotels_gstin_when_registered" CHECK (((NOT gst_registered) OR (gstin IS NOT NULL)));

alter table hms.hotels add constraint "hotels_times" CHECK (((check_in_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'::text) AND (check_out_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'::text)));

alter table hms.invoices add constraint "invoices_pkey" PRIMARY KEY (id);

alter table hms.invoices add constraint "invoices_amount" CHECK ((amount_paise >= 0));

alter table hms.invoices add constraint "invoices_paid" CHECK (((status = 'paid'::text) = (paid_on IS NOT NULL)));

alter table hms.invoices add constraint "invoices_period" CHECK ((period_end >= period_start));

alter table hms.invoices add constraint "invoices_status" CHECK ((status = ANY (ARRAY['due'::text, 'paid'::text, 'void'::text])));

alter table hms.login_attempts add constraint "login_attempts_pkey" PRIMARY KEY (user_id);

alter table hms.mfa_recovery_codes add constraint "mfa_recovery_codes_pkey" PRIMARY KEY (id);

alter table hms.permissions add constraint "permissions_pkey" PRIMARY KEY (code);

alter table hms.plans add constraint "plans_pkey" PRIMARY KEY (code);

alter table hms.plans add constraint "plans_features" CHECK ((features <@ ARRAY['csv_export'::text, 'audit_history'::text]));

alter table hms.plans add constraint "plans_grace_days" CHECK (((grace_days >= 0) AND (grace_days <= 90)));

alter table hms.plans add constraint "plans_name" CHECK (((length(btrim(name)) >= 1) AND (length(btrim(name)) <= 40)));

alter table hms.plans add constraint "plans_price_paise_check" CHECK ((price_paise >= 0));

alter table hms.plans add constraint "plans_report_months_check" CHECK ((report_months > 0));

alter table hms.plans add constraint "plans_room_limit_check" CHECK ((room_limit > 0));

alter table hms.plans add constraint "plans_staff_limit_check" CHECK ((staff_limit > 0));

alter table hms.plans add constraint "plans_trial_days_check" CHECK ((trial_days > 0));

alter table hms.rate_limits add constraint "rate_limits_pkey" PRIMARY KEY (key, window_start);

alter table hms.retention_settings add constraint "retention_settings_pkey" PRIMARY KEY (id);

alter table hms.retention_settings add constraint "retention_settings_days" CHECK (((photo_retention_days IS NULL) OR ((photo_retention_days >= 1) AND (photo_retention_days <= 3650))));

alter table hms.retention_settings add constraint "retention_settings_one_row" CHECK (id);

alter table hms.role_permissions add constraint "role_permissions_pkey" PRIMARY KEY (hotel_id, role, permission);

alter table hms.role_permissions add constraint "reports_are_owner_only" CHECK (((role = 'owner'::hms.hotel_role) OR (permission <> 'report.view'::text)));

alter table hms.security_settings add constraint "security_settings_pkey" PRIMARY KEY (id);

alter table hms.security_settings add constraint "security_settings_lockout_minutes_check" CHECK ((lockout_minutes >= 1));

alter table hms.security_settings add constraint "security_settings_max_failed_logins_check" CHECK ((max_failed_logins >= 1));

alter table hms.security_settings add constraint "security_settings_one_row" CHECK (id);

alter table hms.sessions add constraint "sessions_pkey" PRIMARY KEY (id);

alter table hms.subscription_changes add constraint "subscription_changes_pkey" PRIMARY KEY (id);

alter table hms.subscription_changes add constraint "subscription_changes_dates" CHECK (((ends_on IS NULL) OR (ends_on >= starts_on)));

alter table hms.subscriptions add constraint "subscriptions_pkey" PRIMARY KEY (hotel_id);

alter table hms.subscriptions add constraint "subscriptions_end" CHECK (((ends_at IS NULL) OR (ends_at > started_at)));

alter table hms.subscriptions add constraint "subscriptions_overrides" CHECK (((price_override_paise >= 0) AND (room_limit_override > 0) AND (staff_limit_override > 0) AND (report_months_override > 0)));

alter table hms.users add constraint "users_pkey" PRIMARY KEY (id);

alter table hms.users add constraint "users_email_check" CHECK ((email = lower(email)));

CREATE INDEX audit_log_hotel_id_created_at_idx ON hms.audit_log USING btree (hotel_id, created_at);

CREATE INDEX devices_hotel_id_idx ON hms.devices USING btree (hotel_id);

CREATE UNIQUE INDEX devices_bill_series_key ON hms.devices USING btree (hotel_id, bill_series) WHERE (bill_series IS NOT NULL);

CREATE UNIQUE INDEX gst_brackets_name_key ON hms.gst_brackets USING btree (name);

CREATE UNIQUE INDEX gst_rates_bracket_id_effective_from_key ON hms.gst_rates USING btree (bracket_id, effective_from);

CREATE INDEX hotel_members_user_id_idx ON hms.hotel_members USING btree (user_id);

CREATE INDEX invoices_hotel_id_period_start_idx ON hms.invoices USING btree (hotel_id, period_start);

CREATE INDEX mfa_recovery_codes_user_id_idx ON hms.mfa_recovery_codes USING btree (user_id);

CREATE INDEX sessions_user_id_idx ON hms.sessions USING btree (user_id);

CREATE INDEX subscription_changes_hotel_id_changed_at_idx ON hms.subscription_changes USING btree (hotel_id, changed_at);

CREATE UNIQUE INDEX users_email_key ON hms.users USING btree (email);

alter table hms.audit_log add constraint "audit_log_actor_user_id_fkey" FOREIGN KEY (actor_user_id) REFERENCES hms.users(id) ON UPDATE CASCADE ON DELETE SET NULL;

alter table hms.audit_log add constraint "audit_log_hotel_id_fkey" FOREIGN KEY (hotel_id) REFERENCES hms.hotels(id) ON UPDATE CASCADE ON DELETE SET NULL;

alter table hms.default_role_permissions add constraint "default_role_permissions_permission_fkey" FOREIGN KEY (permission) REFERENCES hms.permissions(code) ON UPDATE CASCADE ON DELETE RESTRICT;

alter table hms.devices add constraint "devices_hotel_id_fkey" FOREIGN KEY (hotel_id) REFERENCES hms.hotels(id) ON UPDATE CASCADE ON DELETE RESTRICT;

alter table hms.devices add constraint "devices_removed_by_fkey" FOREIGN KEY (removed_by) REFERENCES hms.users(id) ON UPDATE CASCADE ON DELETE SET NULL;

alter table hms.devices add constraint "devices_user_id_fkey" FOREIGN KEY (user_id) REFERENCES hms.users(id) ON UPDATE CASCADE ON DELETE RESTRICT;

alter table hms.gst_rates add constraint "gst_rates_bracket_id_fkey" FOREIGN KEY (bracket_id) REFERENCES hms.gst_brackets(id) ON UPDATE CASCADE ON DELETE RESTRICT;

alter table hms.gst_rule add constraint "gst_rule_above_bracket_id_fkey" FOREIGN KEY (above_bracket_id) REFERENCES hms.gst_brackets(id) ON UPDATE CASCADE ON DELETE RESTRICT;

alter table hms.gst_rule add constraint "gst_rule_below_bracket_id_fkey" FOREIGN KEY (below_bracket_id) REFERENCES hms.gst_brackets(id) ON UPDATE CASCADE ON DELETE RESTRICT;

alter table hms.hotel_data_versions add constraint "hotel_data_versions_hotel_id_fkey" FOREIGN KEY (hotel_id) REFERENCES hms.hotels(id) ON UPDATE CASCADE ON DELETE RESTRICT;

alter table hms.hotel_members add constraint "hotel_members_hotel_id_fkey" FOREIGN KEY (hotel_id) REFERENCES hms.hotels(id) ON UPDATE CASCADE ON DELETE RESTRICT;

alter table hms.hotel_members add constraint "hotel_members_user_id_fkey" FOREIGN KEY (user_id) REFERENCES hms.users(id) ON UPDATE CASCADE ON DELETE RESTRICT;

alter table hms.hotel_storage add constraint "hotel_storage_hotel_id_fkey" FOREIGN KEY (hotel_id) REFERENCES hms.hotels(id) ON UPDATE CASCADE ON DELETE RESTRICT;

alter table hms.invoices add constraint "invoices_hotel_id_fkey" FOREIGN KEY (hotel_id) REFERENCES hms.hotels(id) ON UPDATE CASCADE ON DELETE RESTRICT;

alter table hms.invoices add constraint "invoices_plan_code_fkey" FOREIGN KEY (plan_code) REFERENCES hms.plans(code) ON UPDATE CASCADE ON DELETE RESTRICT;

alter table hms.mfa_recovery_codes add constraint "mfa_recovery_codes_user_id_fkey" FOREIGN KEY (user_id) REFERENCES hms.users(id) ON UPDATE CASCADE ON DELETE RESTRICT;

alter table hms.role_permissions add constraint "role_permissions_hotel_id_fkey" FOREIGN KEY (hotel_id) REFERENCES hms.hotels(id) ON UPDATE CASCADE ON DELETE RESTRICT;

alter table hms.role_permissions add constraint "role_permissions_permission_fkey" FOREIGN KEY (permission) REFERENCES hms.permissions(code) ON UPDATE CASCADE ON DELETE RESTRICT;

alter table hms.sessions add constraint "sessions_hotel_id_fkey" FOREIGN KEY (hotel_id) REFERENCES hms.hotels(id) ON UPDATE CASCADE ON DELETE SET NULL;

alter table hms.sessions add constraint "sessions_user_id_fkey" FOREIGN KEY (user_id) REFERENCES hms.users(id) ON UPDATE CASCADE ON DELETE RESTRICT;

alter table hms.subscription_changes add constraint "subscription_changes_hotel_id_fkey" FOREIGN KEY (hotel_id) REFERENCES hms.hotels(id) ON UPDATE CASCADE ON DELETE RESTRICT;

alter table hms.subscription_changes add constraint "subscription_changes_plan_code_fkey" FOREIGN KEY (plan_code) REFERENCES hms.plans(code) ON UPDATE CASCADE ON DELETE RESTRICT;

alter table hms.subscriptions add constraint "subscriptions_hotel_id_fkey" FOREIGN KEY (hotel_id) REFERENCES hms.hotels(id) ON UPDATE CASCADE ON DELETE RESTRICT;

alter table hms.subscriptions add constraint "subscriptions_plan_code_fkey" FOREIGN KEY (plan_code) REFERENCES hms.plans(code) ON UPDATE CASCADE ON DELETE RESTRICT;

alter table hms.app_settings enable row level security;

alter table hms.audit_log enable row level security;

alter table hms.default_role_permissions enable row level security;

alter table hms.devices enable row level security;

alter table hms.gst_brackets enable row level security;

alter table hms.gst_rates enable row level security;

alter table hms.gst_rule enable row level security;

alter table hms.hotel_data_versions enable row level security;

alter table hms.hotel_members enable row level security;

alter table hms.hotel_storage enable row level security;

alter table hms.hotels enable row level security;

alter table hms.invoices enable row level security;

alter table hms.login_attempts enable row level security;

alter table hms.mfa_recovery_codes enable row level security;

alter table hms.permissions enable row level security;

alter table hms.plans enable row level security;

alter table hms.rate_limits enable row level security;

alter table hms.retention_settings enable row level security;

alter table hms.role_permissions enable row level security;

alter table hms.security_settings enable row level security;

alter table hms.sessions enable row level security;

alter table hms.subscription_changes enable row level security;

alter table hms.subscriptions enable row level security;

alter table hms.users enable row level security;

create policy "app_settings_change" on hms.app_settings as permissive for update to public using (hms.app_is_super()) with check (hms.app_is_super());

create policy "app_settings_read" on hms.app_settings as permissive for select to public using (true);

create policy "audit_add" on hms.audit_log as permissive for insert to public with check ((((actor_user_id = hms.app_user_id()) AND ((hotel_id IS NULL) OR ((hotel_id = ( SELECT hms.app_hotel_id() AS app_hotel_id)) AND ( SELECT hms.app_access_ok() AS app_access_ok)))) OR ((hms.app_user_id() IS NULL) AND (actor_user_id IS NULL) AND (hotel_id IS NULL) AND (action = 'login.failed'::text))));

create policy "audit_read" on hms.audit_log as permissive for select to public using ((hms.app_is_super() OR ((hotel_id = ( SELECT hms.app_hotel_id() AS app_hotel_id)) AND ( SELECT hms.app_access_ok() AS app_access_ok))));

create policy "defaults_add" on hms.default_role_permissions as permissive for insert to public with check (hms.app_is_super());

create policy "defaults_read" on hms.default_role_permissions as permissive for select to public using (true);

create policy "defaults_remove" on hms.default_role_permissions as permissive for delete to public using (hms.app_is_super());

create policy "devices_add" on hms.devices as permissive for insert to public with check (((hotel_id = ( SELECT hms.app_hotel_id() AS app_hotel_id)) AND ( SELECT hms.app_access_ok() AS app_access_ok) AND (user_id = hms.app_user_id())));

create policy "devices_change" on hms.devices as permissive for update to public using (((hotel_id = ( SELECT hms.app_hotel_id() AS app_hotel_id)) AND ( SELECT hms.app_access_ok() AS app_access_ok) AND ((user_id = hms.app_user_id()) OR (hms.app_hotel_role() = 'owner'::hms.hotel_role) OR hms.app_is_super()))) with check (((removed_at IS NULL) OR (hms.app_hotel_role() = 'owner'::hms.hotel_role) OR hms.app_is_super()));

create policy "devices_read" on hms.devices as permissive for select to public using (((hotel_id = ( SELECT hms.app_hotel_id() AS app_hotel_id)) AND ( SELECT hms.app_access_ok() AS app_access_ok) AND ((user_id = hms.app_user_id()) OR (hms.app_hotel_role() = 'owner'::hms.hotel_role) OR hms.app_is_super())));

create policy "gst_brackets_add" on hms.gst_brackets as permissive for insert to public with check (hms.app_is_super());

create policy "gst_brackets_change" on hms.gst_brackets as permissive for update to public using (hms.app_is_super()) with check (hms.app_is_super());

create policy "gst_brackets_read" on hms.gst_brackets as permissive for select to public using (true);

create policy "gst_rates_add" on hms.gst_rates as permissive for insert to public with check (hms.app_is_super());

create policy "gst_rates_read" on hms.gst_rates as permissive for select to public using (true);

create policy "gst_rule_change" on hms.gst_rule as permissive for update to public using (hms.app_is_super()) with check (hms.app_is_super());

create policy "gst_rule_read" on hms.gst_rule as permissive for select to public using (true);

create policy "hotel_data_versions_read" on hms.hotel_data_versions as permissive for select to public using (hms.app_can_access(hotel_id));

create policy "members_add" on hms.hotel_members as permissive for insert to public with check (((hotel_id = ( SELECT hms.app_hotel_id() AS app_hotel_id)) AND ( SELECT hms.app_access_ok() AS app_access_ok) AND (hms.app_is_super() OR ((role = 'manager'::hms.hotel_role) AND hms.app_has_permission('staff.manage'::text)))));

create policy "members_change" on hms.hotel_members as permissive for update to public using (((hotel_id = ( SELECT hms.app_hotel_id() AS app_hotel_id)) AND ( SELECT hms.app_access_ok() AS app_access_ok) AND (role = 'manager'::hms.hotel_role) AND (user_id <> hms.app_user_id()) AND hms.app_has_permission('staff.manage'::text)));

create policy "members_read" on hms.hotel_members as permissive for select to public using (((user_id = hms.app_user_id()) OR hms.app_is_super() OR ((hotel_id = ( SELECT hms.app_hotel_id() AS app_hotel_id)) AND ( SELECT hms.app_access_ok() AS app_access_ok))));

create policy "hotel_storage_add" on hms.hotel_storage as permissive for insert to public with check ((hms.app_can_access(hotel_id) AND (hms.app_is_super() OR (hms.app_hotel_role() = 'owner'::hms.hotel_role))));

create policy "hotel_storage_change" on hms.hotel_storage as permissive for update to public using ((hms.app_can_access(hotel_id) AND (hms.app_is_super() OR (hms.app_hotel_role() = 'owner'::hms.hotel_role)))) with check ((hms.app_can_access(hotel_id) AND (hms.app_is_super() OR (hms.app_hotel_role() = 'owner'::hms.hotel_role))));

create policy "hotel_storage_read" on hms.hotel_storage as permissive for select to public using ((hms.app_is_super() OR hms.app_can_access(hotel_id)));

create policy "hotels_add" on hms.hotels as permissive for insert to public with check (hms.app_is_super());

create policy "hotels_change" on hms.hotels as permissive for update to public using (hms.app_is_super()) with check (hms.app_is_super());

create policy "hotels_edit_profile" on hms.hotels as permissive for update to public using (((id = hms.app_hotel_id()) AND hms.app_has_permission('hotel.edit'::text))) with check (((id = hms.app_hotel_id()) AND hms.app_has_permission('hotel.edit'::text)));

create policy "hotels_read" on hms.hotels as permissive for select to public using ((hms.app_is_super() OR (EXISTS ( SELECT 1
   FROM hms.hotel_members m
  WHERE ((m.hotel_id = hotels.id) AND (m.user_id = hms.app_user_id()) AND (m.removed_at IS NULL))))));

create policy "invoices_add" on hms.invoices as permissive for insert to public with check (hms.app_is_super());

create policy "invoices_change" on hms.invoices as permissive for update to public using (hms.app_is_super()) with check (hms.app_is_super());

create policy "invoices_read" on hms.invoices as permissive for select to public using ((hms.app_is_super() OR (hms.app_can_access(hotel_id) AND hms.app_has_permission('report.view'::text))));

create policy "mfa_codes_own" on hms.mfa_recovery_codes as permissive for all to public using ((user_id = hms.app_user_id())) with check ((user_id = hms.app_user_id()));

create policy "permissions_read" on hms.permissions as permissive for select to public using (true);

create policy "plans_change" on hms.plans as permissive for update to public using (hms.app_is_super()) with check (hms.app_is_super());

create policy "plans_read" on hms.plans as permissive for select to public using (true);

create policy "retention_settings_change" on hms.retention_settings as permissive for update to public using (hms.app_is_super()) with check (hms.app_is_super());

create policy "retention_settings_read" on hms.retention_settings as permissive for select to public using (true);

create policy "role_permissions_add" on hms.role_permissions as permissive for insert to public with check (((hotel_id = ( SELECT hms.app_hotel_id() AS app_hotel_id)) AND ( SELECT hms.app_access_ok() AS app_access_ok) AND (hms.app_is_super() OR ((role = 'manager'::hms.hotel_role) AND (hms.app_hotel_role() = 'owner'::hms.hotel_role)))));

create policy "role_permissions_read" on hms.role_permissions as permissive for select to public using (((hotel_id = ( SELECT hms.app_hotel_id() AS app_hotel_id)) AND ( SELECT hms.app_access_ok() AS app_access_ok)));

create policy "role_permissions_remove" on hms.role_permissions as permissive for delete to public using (((hotel_id = ( SELECT hms.app_hotel_id() AS app_hotel_id)) AND ( SELECT hms.app_access_ok() AS app_access_ok) AND (role = 'manager'::hms.hotel_role) AND (hms.app_hotel_role() = 'owner'::hms.hotel_role)));

create policy "sessions_own" on hms.sessions as permissive for all to public using ((user_id = hms.app_user_id()));

create policy "subscription_changes_add" on hms.subscription_changes as permissive for insert to public with check (hms.app_is_super());

create policy "subscription_changes_read" on hms.subscription_changes as permissive for select to public using ((hms.app_is_super() OR (hms.app_can_access(hotel_id) AND hms.app_has_permission('report.view'::text))));

create policy "subscriptions_add" on hms.subscriptions as permissive for insert to public with check ((hms.app_is_super() AND ((hotel_id = ( SELECT hms.app_hotel_id() AS app_hotel_id)) AND ( SELECT hms.app_access_ok() AS app_access_ok))));

create policy "subscriptions_change" on hms.subscriptions as permissive for update to public using (hms.app_is_super()) with check (hms.app_is_super());

create policy "subscriptions_read" on hms.subscriptions as permissive for select to public using ((hms.app_is_super() OR ((hotel_id = ( SELECT hms.app_hotel_id() AS app_hotel_id)) AND ( SELECT hms.app_access_ok() AS app_access_ok))));

create policy "users_add" on hms.users as permissive for insert to public with check (((NOT is_super_user) AND must_change_password AND (hms.app_is_super() OR hms.app_has_permission('staff.manage'::text))));

create policy "users_change_self" on hms.users as permissive for update to public using ((id = hms.app_user_id()));

create policy "users_read" on hms.users as permissive for select to public using (((id = hms.app_user_id()) OR hms.app_is_super() OR hms.app_works_in_current_hotel(id)));

create trigger audit_mark_support BEFORE INSERT ON hms.audit_log FOR EACH ROW EXECUTE FUNCTION hms.audit_mark_support();

create trigger devices_version_delete AFTER DELETE ON hms.devices REFERENCING OLD TABLE AS changed_rows FOR EACH STATEMENT EXECUTE FUNCTION hms.bump_hotel_version();

create trigger devices_version_insert AFTER INSERT ON hms.devices REFERENCING NEW TABLE AS changed_rows FOR EACH STATEMENT EXECUTE FUNCTION hms.bump_hotel_version();

create trigger devices_version_update AFTER UPDATE ON hms.devices REFERENCING NEW TABLE AS changed_rows FOR EACH STATEMENT EXECUTE FUNCTION hms.bump_hotel_version();

create trigger hotel_members_version_delete AFTER DELETE ON hms.hotel_members REFERENCING OLD TABLE AS changed_rows FOR EACH STATEMENT EXECUTE FUNCTION hms.bump_hotel_version();

create trigger hotel_members_version_insert AFTER INSERT ON hms.hotel_members REFERENCING NEW TABLE AS changed_rows FOR EACH STATEMENT EXECUTE FUNCTION hms.bump_hotel_version();

create trigger hotel_members_version_update AFTER UPDATE ON hms.hotel_members REFERENCING NEW TABLE AS changed_rows FOR EACH STATEMENT EXECUTE FUNCTION hms.bump_hotel_version();

create trigger hotel_storage_version_insert AFTER INSERT ON hms.hotel_storage REFERENCING NEW TABLE AS changed_rows FOR EACH STATEMENT EXECUTE FUNCTION hms.bump_hotel_version();

create trigger hotel_storage_version_update AFTER UPDATE ON hms.hotel_storage REFERENCING NEW TABLE AS changed_rows FOR EACH STATEMENT EXECUTE FUNCTION hms.bump_hotel_version();

create trigger hotels_guard_status BEFORE UPDATE ON hms.hotels FOR EACH ROW EXECUTE FUNCTION hms.hotels_guard_status();

create trigger hotels_version_update AFTER UPDATE ON hms.hotels REFERENCING NEW TABLE AS changed_rows FOR EACH STATEMENT EXECUTE FUNCTION hms.bump_hotel_version_self();

create trigger role_permissions_version_delete AFTER DELETE ON hms.role_permissions REFERENCING OLD TABLE AS changed_rows FOR EACH STATEMENT EXECUTE FUNCTION hms.bump_hotel_version();

create trigger role_permissions_version_insert AFTER INSERT ON hms.role_permissions REFERENCING NEW TABLE AS changed_rows FOR EACH STATEMENT EXECUTE FUNCTION hms.bump_hotel_version();

create trigger role_permissions_version_update AFTER UPDATE ON hms.role_permissions REFERENCING NEW TABLE AS changed_rows FOR EACH STATEMENT EXECUTE FUNCTION hms.bump_hotel_version();

create trigger subscriptions_version_delete AFTER DELETE ON hms.subscriptions REFERENCING OLD TABLE AS changed_rows FOR EACH STATEMENT EXECUTE FUNCTION hms.bump_hotel_version();

create trigger subscriptions_version_insert AFTER INSERT ON hms.subscriptions REFERENCING NEW TABLE AS changed_rows FOR EACH STATEMENT EXECUTE FUNCTION hms.bump_hotel_version();

create trigger subscriptions_version_update AFTER UPDATE ON hms.subscriptions REFERENCING NEW TABLE AS changed_rows FOR EACH STATEMENT EXECUTE FUNCTION hms.bump_hotel_version();

grant select on hms.app_settings to hms_app;

grant update ("address", "email", "gstin", "logo", "name", "phone", "updated_at", "updated_by") on hms.app_settings to hms_app;

grant insert, select on hms.audit_log to hms_app;

grant insert, select, delete on hms.default_role_permissions to hms_app;

grant insert on hms.devices to hms_app;

grant select ("bill_series", "hotel_id", "id", "last_seen_at", "name", "registered_at", "removed_at", "removed_by", "user_id") on hms.devices to hms_app;

grant update ("last_seen_at", "name", "removed_at", "removed_by") on hms.devices to hms_app;

grant insert, select on hms.gst_brackets to hms_app;

grant update ("retired_at") on hms.gst_brackets to hms_app;

grant insert, select on hms.gst_rates to hms_app;

grant select on hms.gst_rule to hms_app;

grant update ("above_bracket_id", "below_bracket_id", "threshold_paise", "updated_at") on hms.gst_rule to hms_app;

grant select on hms.hotel_data_versions to hms_app;

grant insert, select on hms.hotel_members to hms_app;

grant update ("removed_at") on hms.hotel_members to hms_app;

grant insert, select, update on hms.hotel_storage to hms_app;

grant insert, select on hms.hotels to hms_app;

grant update ("address", "check_in_time", "check_out_time", "contact_email", "currency", "gst_registered", "gstin", "name", "prices_include_gst", "state", "status", "time_zone", "website") on hms.hotels to hms_app;

grant insert, select on hms.invoices to hms_app;

grant update ("gateway", "gateway_ref", "paid_note", "paid_on", "status", "updated_at") on hms.invoices to hms_app;

grant insert, select, delete on hms.mfa_recovery_codes to hms_app;

grant update ("used_at") on hms.mfa_recovery_codes to hms_app;

grant select on hms.permissions to hms_app;

grant select on hms.plans to hms_app;

grant update ("features", "grace_days", "name", "price_paise", "report_months", "room_limit", "staff_limit", "trial_days") on hms.plans to hms_app;

grant select on hms.retention_settings to hms_app;

grant update ("photo_retention_days", "updated_at", "updated_by") on hms.retention_settings to hms_app;

grant insert, select, delete on hms.role_permissions to hms_app;

grant insert, select, delete on hms.sessions to hms_app;

grant update ("hotel_id", "support_reason", "support_started_at") on hms.sessions to hms_app;

grant insert, select on hms.subscription_changes to hms_app;

grant insert, select on hms.subscriptions to hms_app;

grant update ("ends_at", "plan_code", "price_override_paise", "report_months_override", "room_limit_override", "staff_limit_override", "started_at", "trial_ends_at") on hms.subscriptions to hms_app;

grant insert, select on hms.users to hms_app;

grant update ("must_change_password") on hms.users to hms_app;

insert into hms.plans ("code", "name", "price_paise", "trial_days", "room_limit", "staff_limit", "report_months", "sort_order", "features", "grace_days") values
  ('trial', 'Trial', 0, 14, 10, 2, 3, 1, '{}'::text[], 7),
  ('starter', 'Starter', 99900, null, 10, 2, 3, 2, '{}'::text[], 7),
  ('growth', 'Growth', 249900, null, 40, 5, 12, 3, '{"csv_export"}'::text[], 7),
  ('pro', 'Pro', 499900, null, 100, null, null, 4, '{"csv_export","audit_history"}'::text[], 7),
  ('enterprise', 'Enterprise', null, null, null, null, null, 5, '{"csv_export","audit_history"}'::text[], 7)
on conflict do nothing;

insert into hms.permissions ("code") values
  ('booking.edit'),
  ('booking.cancel'),
  ('guest.edit'),
  ('guest.view_id'),
  ('payment.record'),
  ('payment.refund'),
  ('bill.create'),
  ('bill.remove_gst'),
  ('bill.credit_note'),
  ('room.status'),
  ('room.edit'),
  ('hotel.edit'),
  ('staff.manage'),
  ('report.view')
on conflict do nothing;

insert into hms.default_role_permissions ("role", "permission") values
  ('owner', 'booking.edit'),
  ('owner', 'booking.cancel'),
  ('owner', 'guest.edit'),
  ('owner', 'guest.view_id'),
  ('owner', 'payment.record'),
  ('owner', 'payment.refund'),
  ('owner', 'bill.create'),
  ('owner', 'bill.remove_gst'),
  ('owner', 'bill.credit_note'),
  ('owner', 'room.status'),
  ('owner', 'room.edit'),
  ('owner', 'hotel.edit'),
  ('owner', 'staff.manage'),
  ('owner', 'report.view'),
  ('manager', 'booking.edit'),
  ('manager', 'booking.cancel'),
  ('manager', 'guest.edit'),
  ('manager', 'guest.view_id'),
  ('manager', 'payment.record'),
  ('manager', 'bill.create'),
  ('manager', 'bill.remove_gst'),
  ('manager', 'room.status')
on conflict do nothing;

insert into hms.gst_brackets ("id", "name", "retired_at", "created_at") values
  ('d45f42d1-cbd4-4aa2-ba82-ccf0f941c42b', '0%', null, '2026-12-31T19:06:46.361Z'),
  ('765816ae-9e60-4a02-ae60-6825b99d09c2', '5%', null, '2026-12-31T19:06:46.361Z'),
  ('1cf02b54-4afd-48bb-85d1-0ccb2ac2f4ea', '18%', null, '2026-12-31T19:06:46.361Z')
on conflict do nothing;

insert into hms.gst_rates ("id", "bracket_id", "rate_bp", "effective_from", "created_at") values
  ('80873927-7b5a-4748-b3e6-e0fc16af28ed', 'd45f42d1-cbd4-4aa2-ba82-ccf0f941c42b', 0, '2017-06-30T18:30:00.000Z', '2026-12-31T19:06:46.361Z'),
  ('e8582290-d02d-4bc7-af7a-3301bb65c852', '765816ae-9e60-4a02-ae60-6825b99d09c2', 500, '2017-06-30T18:30:00.000Z', '2026-12-31T19:06:46.361Z'),
  ('5ccfb01d-4dd4-45ac-9f52-52dd29ec9410', '1cf02b54-4afd-48bb-85d1-0ccb2ac2f4ea', 1800, '2017-06-30T18:30:00.000Z', '2026-12-31T19:06:46.361Z')
on conflict do nothing;

insert into hms.gst_rule ("id", "threshold_paise", "below_bracket_id", "above_bracket_id", "updated_at") values
  (true, '750000', '765816ae-9e60-4a02-ae60-6825b99d09c2', '1cf02b54-4afd-48bb-85d1-0ccb2ac2f4ea', '2026-12-31T19:06:46.361Z')
on conflict do nothing;

insert into hms.security_settings ("id", "max_failed_logins", "lockout_minutes") values
  (true, 5, 15)
on conflict do nothing;

insert into hms.retention_settings ("id", "photo_retention_days", "updated_by", "updated_at") values
  (true, null, null, '2026-12-31T19:07:52.520Z')
on conflict do nothing;

insert into hms.app_settings ("id", "name", "email", "gstin", "address", "phone", "logo", "updated_by", "updated_at") values
  (true, 'Hotel management', null, null, null, null, null, null, '2026-12-31T19:08:07.940Z')
on conflict do nothing;

-- The schema of a hotel, for the app (it sets the search path of every request for the hotel from it). Names no one's data.
create or replace function hms.hotel_schema(hotel uuid) returns text
  language sql stable security definer set search_path = ''
as $$ select schema_name from hms.hotels where id = hotel and deleted_at is null $$;
revoke all on function hms.hotel_schema(uuid) from public;
grant execute on function hms.hotel_schema(uuid) to hms_app;

-- Which migration has been applied to which schema: 'hms' for the platform, a hotel's schema for its own tables.
create table hms.schema_migrations (
  schema_name text not null,
  name text not null,
  checksum text not null,
  applied_at timestamp(6) with time zone not null default current_timestamp,
  app_version text,
  primary key (schema_name, name)
);
-- The app may look (the trigger on hotels does); only the provisioner and the migration runner write.
grant select on hms.schema_migrations to hms_app;
