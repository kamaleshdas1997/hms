-- AlterTable
ALTER TABLE "hms"."audit_log" ADD COLUMN     "support" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "hms"."sessions" ADD COLUMN     "support_reason" TEXT,
ADD COLUMN     "support_started_at" TIMESTAMPTZ(6);

-- ===========================================================================
-- Everything below is written by hand.
--
-- Suspending a hotel, and support access for the super user.
--   * A suspended hotel gives its owners and managers no role, so the database itself
--     shows them nothing from it. They can still see that the hotel exists.
--   * A super user who has opened a hotel for support (the app sets app.support)
--     counts as that hotel's owner, so every policy and permission check treats them
--     the same way, suspended or not.
--   * Changes made during support are marked in the audit log by a trigger, so no
--     code can forget to.
-- ===========================================================================

create or replace function hms.app_hotel_role() returns hms.hotel_role
  language sql stable security definer set search_path = '' as $$
  select coalesce(
    (select m.role from hms.hotel_members m
       join hms.users u on u.id = m.user_id
       join hms.hotels h on h.id = m.hotel_id
     where m.hotel_id = hms.app_hotel_id() and m.user_id = hms.app_user_id()
       and m.removed_at is null and h.deleted_at is null and h.status = 'active'
       and not u.must_change_password),
    (select 'owner'::hms.hotel_role from hms.hotels h
     where h.id = hms.app_hotel_id() and h.deleted_at is null
       and current_setting('app.support', true) = 'on' and hms.app_is_super())) $$;

create policy hotels_change on hms.hotels for update
  using (hms.app_is_super()) with check (hms.app_is_super());
grant update (status) on hms.hotels to hms_app;
grant update (support_reason, support_started_at) on hms.sessions to hms_app;

create function hms.audit_mark_support() returns trigger language plpgsql as $$
begin
  new.support := coalesce(current_setting('app.support', true) = 'on', false);
  return new;
end $$;
create trigger audit_mark_support before insert on hms.audit_log
  for each row execute function hms.audit_mark_support();
