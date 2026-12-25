-- CreateTable
CREATE TABLE "hms"."mfa_recovery_codes" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "code_hash" TEXT NOT NULL,
    "used_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "mfa_recovery_codes_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "mfa_recovery_codes_user_id_idx" ON "hms"."mfa_recovery_codes"("user_id");

-- AddForeignKey
ALTER TABLE "hms"."mfa_recovery_codes" ADD CONSTRAINT "mfa_recovery_codes_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "hms"."users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- ===========================================================================
-- Written by hand. Two-step login (#54): Supabase Auth keeps the authenticator factors;
-- the app asks Supabase about them. These are the recovery codes and the lockout check.
-- ===========================================================================
alter table hms.mfa_recovery_codes enable row level security;
create policy mfa_codes_own on hms.mfa_recovery_codes
  using (user_id = hms.app_user_id()) with check (user_id = hms.app_user_id());
grant select, insert, delete on hms.mfa_recovery_codes to hms_app;
grant update (used_at) on hms.mfa_recovery_codes to hms_app;

-- Wrong codes in the last `lockout_minutes`. At `max_failed_logins` the person is locked out of codes for that long,
-- the same numbers as wrong passwords.
create function hms.auth_mfa_locked(person uuid) returns boolean
  language sql stable security definer set search_path = '' as $$
  select (select count(*) from hms.audit_log
          where action = 'mfa.failed' and entity_id = person::text
            and created_at > now() - make_interval(mins => (select lockout_minutes from hms.security_settings limit 1)))
         >= (select max_failed_logins from hms.security_settings limit 1) $$;

grant execute on function hms.auth_mfa_locked(uuid) to hms_app;
