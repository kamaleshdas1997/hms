-- The variable was named "found", which clashes with PL/pgSQL's own FOUND. Same behaviour, new name.
create or replace function hms.device_hold_change(
  device uuid, secret text, change uuid, change_table text, change_record text, change_op text,
  change_payload jsonb, change_time timestamptz, change_sent timestamptz, why text, only_if_ended boolean)
  returns boolean language plpgsql security definer set search_path = '' as $$
declare owner_row record;
begin
  select * into owner_row from hms.device_owner(device, secret);
  if not found or owner_row.removed then return false; end if;
  if only_if_ended and not hms.device_access_ended(device, secret) then return false; end if;
  if exists (select 1 from hms.sync_changes where id = change) then return true; end if;
  insert into hms.sync_changes
    (id, hotel_id, user_id, device_id, table_name, record_id, op, payload, device_time, sent_at, status, reason)
  values (change, owner_row.hotel_id, owner_row.user_id, device, change_table, change_record, change_op,
          change_payload, change_time, change_sent, 'held', why);
  insert into hms.audit_log (id, hotel_id, actor_user_id, action, entity_type, entity_id, after)
  values (gen_random_uuid(), owner_row.hotel_id, owner_row.user_id, 'sync.held', change_table, change_record,
          jsonb_build_object('changeId', change, 'deviceId', device, 'reason', why));
  return true;
end $$;
