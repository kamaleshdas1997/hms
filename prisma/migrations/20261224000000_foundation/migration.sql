-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "hms";

-- CreateEnum
CREATE TYPE "hms"."hotel_role" AS ENUM ('owner', 'manager');

-- CreateEnum
CREATE TYPE "hms"."hotel_status" AS ENUM ('active', 'suspended');

-- CreateTable
CREATE TABLE "hms"."plans" (
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "price_paise" INTEGER,
    "trial_days" INTEGER,
    "room_limit" INTEGER,
    "staff_limit" INTEGER,
    "report_months" INTEGER,
    "sort_order" INTEGER NOT NULL,

    CONSTRAINT "plans_pkey" PRIMARY KEY ("code")
);

-- CreateTable
CREATE TABLE "hms"."permissions" (
    "code" TEXT NOT NULL,

    CONSTRAINT "permissions_pkey" PRIMARY KEY ("code")
);

-- CreateTable
CREATE TABLE "hms"."default_role_permissions" (
    "role" "hms"."hotel_role" NOT NULL,
    "permission" TEXT NOT NULL,

    CONSTRAINT "default_role_permissions_pkey" PRIMARY KEY ("role","permission")
);

-- CreateTable
CREATE TABLE "hms"."users" (
    "id" UUID NOT NULL,
    "email" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "is_super_user" BOOLEAN NOT NULL DEFAULT false,
    "must_change_password" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "users_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "hms"."hotels" (
    "id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "time_zone" TEXT NOT NULL DEFAULT 'Asia/Kolkata',
    "status" "hms"."hotel_status" NOT NULL DEFAULT 'active',
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deleted_at" TIMESTAMPTZ(6),

    CONSTRAINT "hotels_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "hms"."hotel_members" (
    "hotel_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "role" "hms"."hotel_role" NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "removed_at" TIMESTAMPTZ(6),

    CONSTRAINT "hotel_members_pkey" PRIMARY KEY ("hotel_id","user_id")
);

-- CreateTable
CREATE TABLE "hms"."role_permissions" (
    "hotel_id" UUID NOT NULL,
    "role" "hms"."hotel_role" NOT NULL,
    "permission" TEXT NOT NULL,

    CONSTRAINT "role_permissions_pkey" PRIMARY KEY ("hotel_id","role","permission")
);

-- CreateTable
CREATE TABLE "hms"."subscriptions" (
    "hotel_id" UUID NOT NULL,
    "plan_code" TEXT NOT NULL,
    "started_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "trial_ends_at" TIMESTAMPTZ(6),

    CONSTRAINT "subscriptions_pkey" PRIMARY KEY ("hotel_id")
);

-- CreateTable
CREATE TABLE "hms"."sessions" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "hotel_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "last_seen_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "sessions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "hms"."audit_log" (
    "id" UUID NOT NULL,
    "hotel_id" UUID,
    "actor_user_id" UUID,
    "action" TEXT NOT NULL,
    "entity_type" TEXT NOT NULL,
    "entity_id" TEXT,
    "before" JSONB,
    "after" JSONB,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "audit_log_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "users_email_key" ON "hms"."users"("email");

-- CreateIndex
CREATE INDEX "hotel_members_user_id_idx" ON "hms"."hotel_members"("user_id");

-- CreateIndex
CREATE INDEX "sessions_user_id_idx" ON "hms"."sessions"("user_id");

-- CreateIndex
CREATE INDEX "audit_log_hotel_id_created_at_idx" ON "hms"."audit_log"("hotel_id", "created_at");

-- AddForeignKey
ALTER TABLE "hms"."default_role_permissions" ADD CONSTRAINT "default_role_permissions_permission_fkey" FOREIGN KEY ("permission") REFERENCES "hms"."permissions"("code") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "hms"."hotel_members" ADD CONSTRAINT "hotel_members_hotel_id_fkey" FOREIGN KEY ("hotel_id") REFERENCES "hms"."hotels"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "hms"."hotel_members" ADD CONSTRAINT "hotel_members_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "hms"."users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "hms"."role_permissions" ADD CONSTRAINT "role_permissions_hotel_id_fkey" FOREIGN KEY ("hotel_id") REFERENCES "hms"."hotels"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "hms"."role_permissions" ADD CONSTRAINT "role_permissions_permission_fkey" FOREIGN KEY ("permission") REFERENCES "hms"."permissions"("code") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "hms"."subscriptions" ADD CONSTRAINT "subscriptions_hotel_id_fkey" FOREIGN KEY ("hotel_id") REFERENCES "hms"."hotels"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "hms"."subscriptions" ADD CONSTRAINT "subscriptions_plan_code_fkey" FOREIGN KEY ("plan_code") REFERENCES "hms"."plans"("code") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "hms"."sessions" ADD CONSTRAINT "sessions_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "hms"."users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "hms"."sessions" ADD CONSTRAINT "sessions_hotel_id_fkey" FOREIGN KEY ("hotel_id") REFERENCES "hms"."hotels"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "hms"."audit_log" ADD CONSTRAINT "audit_log_hotel_id_fkey" FOREIGN KEY ("hotel_id") REFERENCES "hms"."hotels"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "hms"."audit_log" ADD CONSTRAINT "audit_log_actor_user_id_fkey" FOREIGN KEY ("actor_user_id") REFERENCES "hms"."users"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- ===========================================================================
-- Everything below is written by hand: rules, starting data and the row-level
-- security that keeps hotels apart.
--
-- How isolation works
--   * The web app connects as a login in the hms_app role. It owns nothing and
--     cannot bypass row-level security.
--   * Each transaction sets app.user_id and app.hotel_id (see src/server/db.ts).
--   * Policies do not trust app.hotel_id alone. They also look up that the user
--     really belongs to that hotel, so a wrong hotel id shows nothing.
--   * A user who still has a temporary password counts as having no access.
-- ===========================================================================

-- Roles belong to the whole database server, so another database may have made it.
do $$ begin
  if not exists (select 1 from pg_roles where rolname = 'hms_app') then
    create role hms_app nologin;
  end if;
end $$;

-- ------------------------------------------------------------- rules on values

alter table hms.plans
  add check (price_paise >= 0), add check (trial_days > 0), add check (room_limit > 0),
  add check (staff_limit > 0), add check (report_months > 0);
alter table hms.users add check (email = lower(email));
alter table hms.default_role_permissions add constraint reports_are_owner_only
  check (role = 'owner' or permission <> 'report.view');
alter table hms.role_permissions add constraint reports_are_owner_only
  check (role = 'owner' or permission <> 'report.view');

-- -------------------------------------------------------------- starting data

insert into hms.plans
  (code, name, price_paise, trial_days, room_limit, staff_limit, report_months, sort_order)
values
  ('trial',      'Trial',      0,      14,   10,   2,    3,    1),
  ('starter',    'Starter',    99900,  null, 10,   2,    3,    2),
  ('growth',     'Growth',     249900, null, 40,   5,    12,   3),
  ('pro',        'Pro',        499900, null, 100,  null, null, 4),
  ('enterprise', 'Enterprise', null,   null, null, null, null, 5);

-- A test checks that src/shared/permissions.ts holds the same codes.
insert into hms.permissions (code) values
  ('booking.edit'), ('booking.cancel'), ('guest.edit'), ('guest.view_id'),
  ('payment.record'), ('payment.refund'), ('bill.create'), ('bill.remove_gst'),
  ('bill.credit_note'), ('room.status'), ('room.edit'), ('hotel.edit'),
  ('staff.manage'), ('report.view');

insert into hms.default_role_permissions (role, permission)
  select 'owner', code from hms.permissions;
insert into hms.default_role_permissions (role, permission)
  select 'manager', code from hms.permissions
  where code not in ('payment.refund', 'bill.credit_note', 'room.edit',
                     'hotel.edit', 'staff.manage', 'report.view');

-- ------------------------------------------------- who is asking, and for what
-- The "security definer" functions run as the table owner, so policies can look
-- up membership without triggering themselves.

create function hms.app_user_id() returns uuid language sql stable set search_path = '' as
  $$ select nullif(current_setting('app.user_id', true), '')::uuid $$;

create function hms.app_hotel_id() returns uuid language sql stable set search_path = '' as
  $$ select nullif(current_setting('app.hotel_id', true), '')::uuid $$;

create function hms.app_is_super() returns boolean
  language sql stable security definer set search_path = '' as $$
  select exists (select 1 from hms.users
    where id = hms.app_user_id() and is_super_user and not must_change_password) $$;

-- The caller's role in the selected hotel, or null.
create function hms.app_hotel_role() returns hms.hotel_role
  language sql stable security definer set search_path = '' as $$
  select m.role from hms.hotel_members m
    join hms.users u on u.id = m.user_id
    join hms.hotels h on h.id = m.hotel_id
  where m.hotel_id = hms.app_hotel_id() and m.user_id = hms.app_user_id()
    and m.removed_at is null and h.deleted_at is null
    and not u.must_change_password $$;

create function hms.app_has_permission(wanted text) returns boolean
  language sql stable security definer set search_path = '' as $$
  select exists (select 1 from hms.role_permissions
    where hotel_id = hms.app_hotel_id() and role = hms.app_hotel_role()
      and permission = wanted) $$;

-- Use this in the policy of every hotel-owned table.
create function hms.app_can_access(hotel uuid) returns boolean
  language sql stable security definer set search_path = '' as $$
  select hotel = hms.app_hotel_id()
    and (hms.app_hotel_role() is not null or hms.app_is_super()) $$;

create function hms.app_works_in_current_hotel(person uuid) returns boolean
  language sql stable security definer set search_path = '' as $$
  select hms.app_can_access(hms.app_hotel_id()) and exists (
    select 1 from hms.hotel_members
    where hotel_id = hms.app_hotel_id() and user_id = person) $$;

-- Before a login is known: finds a live session and marks it as used. An idle one,
-- or one that belongs to someone else, is not returned.
create function hms.auth_use_session(session uuid, person uuid, idle_minutes integer)
  returns table (hotel_id uuid, name text, email text,
                 is_super_user boolean, must_change_password boolean)
  language sql volatile security definer set search_path = '' as $$
  update hms.sessions s set last_seen_at = now()
  from hms.users u
  where s.id = session and s.user_id = person and u.id = person
    and s.last_seen_at > now() - make_interval(mins => idle_minutes)
  returning s.hotel_id, u.name, u.email, u.is_super_user, u.must_change_password $$;

-- So that a failed login can be recorded against the account it was aimed at.
create function hms.auth_find_user_id(login_email text) returns uuid
  language sql stable security definer set search_path = '' as $$
  select id from hms.users where email = lower(login_email) $$;

-- ------------------------------------------------------------------- policies

alter table hms.plans                    enable row level security;
alter table hms.permissions              enable row level security;
alter table hms.default_role_permissions enable row level security;
alter table hms.users                    enable row level security;
alter table hms.hotels                   enable row level security;
alter table hms.hotel_members            enable row level security;
alter table hms.role_permissions         enable row level security;
alter table hms.subscriptions            enable row level security;
alter table hms.sessions                 enable row level security;
alter table hms.audit_log                enable row level security;

create policy plans_read on hms.plans for select using (true);
create policy permissions_read on hms.permissions for select using (true);
create policy defaults_read on hms.default_role_permissions for select using (true);

create policy users_read on hms.users for select using
  (id = hms.app_user_id() or hms.app_is_super() or hms.app_works_in_current_hotel(id));
create policy users_add on hms.users for insert with check
  (not is_super_user and must_change_password
   and (hms.app_is_super() or hms.app_has_permission('staff.manage')));
create policy users_change_self on hms.users for update using (id = hms.app_user_id());

create policy hotels_read on hms.hotels for select using
  (hms.app_is_super() or exists (select 1 from hms.hotel_members m
     where m.hotel_id = hotels.id and m.user_id = hms.app_user_id() and m.removed_at is null));
create policy hotels_add on hms.hotels for insert with check (hms.app_is_super());

create policy members_read on hms.hotel_members for select using
  (user_id = hms.app_user_id() or hms.app_is_super() or hms.app_can_access(hotel_id));
create policy members_add on hms.hotel_members for insert with check
  (hms.app_can_access(hotel_id)
   and (hms.app_is_super() or (role = 'manager' and hms.app_has_permission('staff.manage'))));
-- Nobody can bring back or remove themselves.
create policy members_change on hms.hotel_members for update using
  (hms.app_can_access(hotel_id) and role = 'manager' and user_id <> hms.app_user_id()
   and hms.app_has_permission('staff.manage'));

create policy role_permissions_read on hms.role_permissions for select using
  (hms.app_can_access(hotel_id));
-- Only owners change what managers can do, and nobody changes the owner's set.
-- The matching check in the app is canEditManagerPermissions in src/shared/permissions.ts.
create policy role_permissions_add on hms.role_permissions for insert with check
  (hms.app_can_access(hotel_id)
   and (hms.app_is_super() or (role = 'manager' and hms.app_hotel_role() = 'owner')));
create policy role_permissions_remove on hms.role_permissions for delete using
  (hms.app_can_access(hotel_id) and role = 'manager' and hms.app_hotel_role() = 'owner');

create policy subscriptions_read on hms.subscriptions for select using
  (hms.app_is_super() or hms.app_can_access(hotel_id));
create policy subscriptions_add on hms.subscriptions for insert with check
  (hms.app_is_super() and hms.app_can_access(hotel_id));

create policy sessions_own on hms.sessions using (user_id = hms.app_user_id());

create policy audit_read on hms.audit_log for select using
  (hms.app_is_super() or hms.app_can_access(hotel_id));
create policy audit_add on hms.audit_log for insert with check
  ((actor_user_id = hms.app_user_id() and (hotel_id is null or hms.app_can_access(hotel_id)))
   or (hms.app_user_id() is null and actor_user_id is null and hotel_id is null
       and action = 'login.failed'));

-- --------------------------------------------------------------------- grants
-- Supabase's own anon and authenticated roles get nothing, so a login token cannot
-- reach these tables except through the app. Nothing here grants delete on people,
-- hotels or memberships: they are hidden, not erased. The audit log can only be
-- added to and read.

revoke execute on all functions in schema hms from public;
grant usage on schema hms to hms_app;
grant execute on all functions in schema hms to hms_app;

grant select on hms.plans, hms.permissions, hms.default_role_permissions to hms_app;
grant select, insert, update (must_change_password) on hms.users to hms_app;
grant select, insert on hms.hotels, hms.subscriptions, hms.audit_log to hms_app;
grant select, insert, update (removed_at) on hms.hotel_members to hms_app;
grant select, insert, delete on hms.role_permissions to hms_app;
grant select, insert, delete, update (hotel_id) on hms.sessions to hms_app;
