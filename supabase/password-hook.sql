-- Locks a login after too many wrong passwords, and does it inside Supabase Auth, so
-- going around the app to Supabase's own login address does not help.
--
-- Supabase Auth calls hms.auth_password_attempt on every password check (see
-- supabase/config.jsonc, and the README for hosted projects). It sees the Auth user
-- and whether the password was right, and may refuse the login.
--
-- This file can be run more than once. tests/local-stack.ts runs it on the database
-- that Supabase Auth itself uses, which is not the one the tests build.

-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "hms";

-- CreateTable
CREATE TABLE IF NOT EXISTS "hms"."security_settings" (
    "id" BOOLEAN NOT NULL DEFAULT true,
    "max_failed_logins" INTEGER NOT NULL DEFAULT 5,
    "lockout_minutes" INTEGER NOT NULL DEFAULT 15,

    CONSTRAINT "security_settings_pkey" PRIMARY KEY ("id"),
    -- One row only.
    CONSTRAINT "security_settings_one_row" CHECK ("id"),
    CONSTRAINT "security_settings_max_failed_logins_check" CHECK ("max_failed_logins" >= 1),
    CONSTRAINT "security_settings_lockout_minutes_check" CHECK ("lockout_minutes" >= 1)
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "hms"."login_attempts" (
    "user_id" UUID NOT NULL,
    "failed_count" INTEGER NOT NULL DEFAULT 0,
    "last_failed_at" TIMESTAMPTZ(6),
    "locked_until" TIMESTAMPTZ(6),
    "locked_password_hash" TEXT,

    CONSTRAINT "login_attempts_pkey" PRIMARY KEY ("user_id")
);

-- ===========================================================================
-- Everything below is written by hand.
-- ===========================================================================

insert into hms.security_settings (id) values (true) on conflict do nothing;

-- Nobody reads these through the app or the Data API. The hook below runs as the
-- table owner, which row-level security does not apply to.
alter table hms.security_settings enable row level security;
alter table hms.login_attempts enable row level security;
revoke all on hms.security_settings, hms.login_attempts from public;

-- The lock lasts `lockout_minutes` from the failed attempt that caused it, and further
-- attempts do not extend it. A wrong password counts for `lockout_minutes` too: four
-- slips in a year never add up. A new password ends a lock, because only someone who
-- reset it by email, or an administrator, can have changed it.
create or replace function hms.auth_password_attempt(event jsonb) returns jsonb
  language plpgsql volatile security definer set search_path = '' as $$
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
end $$;

-- Only Supabase Auth may call it. Functions are open to everyone unless taken away.
revoke execute on function hms.auth_password_attempt(jsonb) from public;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'supabase_auth_admin') then
    grant usage on schema hms to supabase_auth_admin;
    grant execute on function hms.auth_password_attempt(jsonb) to supabase_auth_admin;
  end if;
end $$;
