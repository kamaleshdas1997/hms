-- A device without a login may hand over work only when its person has really lost access
-- (removed from the hotel, or the hotel suspended or deleted). Someone who merely timed out logs in again.
drop function hms.device_hold_change(uuid, text, uuid, text, text, text, jsonb, timestamptz, timestamptz, text);

create function hms.device_access_ended(device uuid, secret text) returns boolean
  language sql stable security definer set search_path = '' as $$
  select exists (select 1 from hms.device_owner(device, secret) o where not o.removed)
     and not exists (
       select 1 from hms.devices d
       join hms.hotel_members m on m.hotel_id = d.hotel_id and m.user_id = d.user_id and m.removed_at is null
       join hms.hotels h on h.id = d.hotel_id and h.deleted_at is null and h.status = 'active'
       where d.id = device and d.secret_hash = secret) $$;

create function hms.device_hold_change(
  device uuid, secret text, change uuid, change_table text, change_record text, change_op text,
  change_payload jsonb, change_time timestamptz, change_sent timestamptz, why text, only_if_ended boolean)
  returns boolean language plpgsql security definer set search_path = '' as $$
declare found record;
begin
  select * into found from hms.device_owner(device, secret);
  if not found or found.removed then return false; end if;
  if only_if_ended and not hms.device_access_ended(device, secret) then return false; end if;
  if exists (select 1 from hms.sync_changes where id = change) then return true; end if;
  insert into hms.sync_changes
    (id, hotel_id, user_id, device_id, table_name, record_id, op, payload, device_time, sent_at, status, reason)
  values (change, found.hotel_id, found.user_id, device, change_table, change_record, change_op,
          change_payload, change_time, change_sent, 'held', why);
  insert into hms.audit_log (id, hotel_id, actor_user_id, action, entity_type, entity_id, after)
  values (gen_random_uuid(), found.hotel_id, found.user_id, 'sync.held', change_table, change_record,
          jsonb_build_object('changeId', change, 'deviceId', device, 'reason', why));
  return true;
end $$;

revoke all on function hms.device_access_ended(uuid, text),
  hms.device_hold_change(uuid, text, uuid, text, text, text, jsonb, timestamptz, timestamptz, text, boolean) from public;
grant execute on function hms.device_access_ended(uuid, text),
  hms.device_hold_change(uuid, text, uuid, text, text, text, jsonb, timestamptz, timestamptz, text, boolean) to hms_app;
