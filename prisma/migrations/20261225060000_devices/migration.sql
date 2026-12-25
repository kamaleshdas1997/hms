-- CreateTable
CREATE TABLE "hms"."devices" (
    "id" UUID NOT NULL,
    "hotel_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "secret_hash" TEXT NOT NULL,
    "registered_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "last_seen_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "removed_at" TIMESTAMPTZ(6),
    "removed_by" UUID,

    CONSTRAINT "devices_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "devices_hotel_id_idx" ON "hms"."devices"("hotel_id");

-- AddForeignKey
ALTER TABLE "hms"."devices" ADD CONSTRAINT "devices_hotel_id_fkey" FOREIGN KEY ("hotel_id") REFERENCES "hms"."hotels"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "hms"."devices" ADD CONSTRAINT "devices_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "hms"."users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "hms"."devices" ADD CONSTRAINT "devices_removed_by_fkey" FOREIGN KEY ("removed_by") REFERENCES "hms"."users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AlterTable
ALTER TABLE "hms"."sync_changes" ADD COLUMN "review" TEXT,
ADD COLUMN "reviewed_by" UUID,
ADD COLUMN "reviewed_at" TIMESTAMPTZ(6);

-- AddForeignKey
ALTER TABLE "hms"."sync_changes" ADD CONSTRAINT "sync_changes_reviewed_by_fkey" FOREIGN KEY ("reviewed_by") REFERENCES "hms"."users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- ===========================================================================
-- Written by hand.
-- ===========================================================================

-- A change can also be "held": it came from a device whose person has lost access, so it is
-- kept for the owner to approve or discard, and not applied.
alter table hms.sync_changes drop constraint sync_changes_status;
alter table hms.sync_changes add constraint sync_changes_status check (status in ('applied', 'rejected', 'held'));
alter table hms.sync_changes add constraint sync_changes_review check
  ((review is null) or (status = 'held' and review in ('approved', 'discarded')));

alter table hms.devices enable row level security;

-- Owners see every device of the hotel. Everyone else sees only their own.
create policy devices_read on hms.devices for select using
  (hms.app_can_access(hotel_id)
   and (user_id = hms.app_user_id() or hms.app_hotel_role() = 'owner' or hms.app_is_super()));
create policy devices_add on hms.devices for insert
  with check (hms.app_can_access(hotel_id) and user_id = hms.app_user_id());
create policy devices_change on hms.devices for update
  using (hms.app_can_access(hotel_id)
         and (user_id = hms.app_user_id() or hms.app_hotel_role() = 'owner' or hms.app_is_super()))
  with check (removed_at is null or hms.app_hotel_role() = 'owner' or hms.app_is_super());

-- The secret is never readable by the app: it is compared inside the functions below.
grant select (id, hotel_id, user_id, name, registered_at, last_seen_at, removed_at, removed_by)
  on hms.devices to hms_app;
grant insert on hms.devices to hms_app;
grant update (name, last_seen_at, removed_at, removed_by) on hms.devices to hms_app;

-- Only the owner (or the super user) reviews held changes, and only a held one.
create policy sync_review on hms.sync_changes for update
  using (status = 'held' and review is null and hms.app_can_access(hotel_id)
         and (hms.app_hotel_role() = 'owner' or hms.app_is_super()))
  with check (status = 'held' and (hms.app_hotel_role() = 'owner' or hms.app_is_super()));
grant update (review, reviewed_by, reviewed_at) on hms.sync_changes to hms_app;

-- Who a device belongs to, if its secret is right. Works without a login, because a person
-- who lost access can no longer log in, yet their device still holds work.
create function hms.device_owner(device uuid, secret text)
  returns table (hotel_id uuid, user_id uuid, removed boolean)
  language sql stable security definer set search_path = '' as $$
  select d.hotel_id, d.user_id, d.removed_at is not null
  from hms.devices d where d.id = device and d.secret_hash = secret $$;

-- Keeps a change from a person who lost access. It is never applied here.
create function hms.device_hold_change(
  device uuid, secret text, change uuid, change_table text, change_record text, change_op text,
  change_payload jsonb, change_time timestamptz, change_sent timestamptz, why text)
  returns boolean language plpgsql security definer set search_path = '' as $$
declare found record;
begin
  select * into found from hms.device_owner(device, secret);
  if not found or found.removed then return false; end if;
  insert into hms.sync_changes
    (id, hotel_id, user_id, device_id, table_name, record_id, op, payload, device_time, sent_at, status, reason)
  values (change, found.hotel_id, found.user_id, device, change_table, change_record, change_op,
          change_payload, change_time, change_sent, 'held', why)
  on conflict (id) do nothing;
  if found then
    insert into hms.audit_log (id, hotel_id, actor_user_id, action, entity_type, entity_id, after)
    select gen_random_uuid(), found.hotel_id, found.user_id, 'sync.held', change_table, change_record,
           jsonb_build_object('changeId', change, 'deviceId', device, 'reason', why)
    where exists (select 1 from hms.sync_changes where id = change and status = 'held'
                  and not exists (select 1 from hms.audit_log a
                                  where a.action = 'sync.held' and a.after->>'changeId' = change::text));
  end if;
  return true;
end $$;
revoke all on function hms.device_owner(uuid, text), hms.device_hold_change(uuid, text, uuid, text, text, text, jsonb, timestamptz, timestamptz, text) from public;
grant execute on function hms.device_owner(uuid, text), hms.device_hold_change(uuid, text, uuid, text, text, text, jsonb, timestamptz, timestamptz, text) to hms_app;
