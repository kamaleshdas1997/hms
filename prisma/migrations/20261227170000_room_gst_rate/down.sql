-- Undo of 20261227170000_room_gst_rate. Apply it as a new migration.
-- A room whose typed rate no bracket has gets a bracket made for that rate, so no room's GST changes.
drop trigger rooms_rate_and_bracket on hms.rooms;
drop function hms.rooms_rate_and_bracket();

insert into hms.gst_brackets (id, name)
  select gen_random_uuid(), 'Rate ' || (x.bp / 100.0)::numeric(5, 2) || '%'
  from (select distinct gst_rate_bp as bp from hms.rooms) x
  where not exists (select 1 from hms.gst_brackets b where hms.gst_bracket_rate(b.id) = x.bp);
insert into hms.gst_rates (id, bracket_id, rate_bp, effective_from)
  select gen_random_uuid(), b.id, (substring(b.name from '^Rate ([0-9.]+)%$')::numeric * 100)::int, '2017-07-01'
  from hms.gst_brackets b
  where b.name ~ '^Rate [0-9.]+%$' and not exists (select 1 from hms.gst_rates r where r.bracket_id = b.id);
update hms.rooms r set gst_bracket_id =
  (select b.id from hms.gst_brackets b where hms.gst_bracket_rate(b.id) = r.gst_rate_bp order by b.created_at limit 1)
  where r.gst_bracket_id is null or hms.gst_bracket_rate(r.gst_bracket_id) <> r.gst_rate_bp;

alter table hms.rooms alter column gst_bracket_id set not null;
alter table hms.rooms drop column gst_rate_bp;
drop function hms.gst_bracket_rate(uuid);
