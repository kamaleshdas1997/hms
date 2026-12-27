-- The owner types the GST rate of each room. It used to come from a list of brackets kept by the super user.
-- Bookings and bills keep the rate saved on them: nothing here touches them.
ALTER TABLE "hms"."rooms" ADD COLUMN "gst_rate_bp" INTEGER;

-- ===========================================================================
-- Written by hand.
-- ===========================================================================

-- The rate a bracket has today: the latest one that has started, or its first one if none has.
create function hms.gst_bracket_rate(bracket uuid) returns int language sql stable set search_path = '' as $$
  select r.rate_bp from hms.gst_rates r where r.bracket_id = bracket
  order by (r.effective_from <= (now() at time zone 'Asia/Kolkata')::date) desc,
           case when r.effective_from <= (now() at time zone 'Asia/Kolkata')::date then r.effective_from end desc,
           r.effective_from
  limit 1
$$;

-- Every room keeps the rate it has today.
update hms.rooms set gst_rate_bp = hms.gst_bracket_rate(gst_bracket_id);

alter table hms.rooms alter column gst_rate_bp set not null;
alter table hms.rooms alter column gst_bracket_id drop not null;
alter table hms.rooms add constraint rooms_gst_rate check (gst_rate_bp between 0 and 10000);
grant update (gst_rate_bp) on hms.rooms to hms_app;

-- The previous release knows only brackets. While it runs on this database, a bracket it saves sets the rate too. The
-- other way round, a typed rate points the room at a bracket with that rate, or at none, so that going back to the
-- previous release never charges an old rate.
create function hms.rooms_rate_and_bracket() returns trigger language plpgsql set search_path = '' as $$
begin
  if (tg_op = 'INSERT' and new.gst_rate_bp is null)
     or (tg_op = 'UPDATE' and new.gst_bracket_id is distinct from old.gst_bracket_id and new.gst_rate_bp = old.gst_rate_bp) then
    new.gst_rate_bp := hms.gst_bracket_rate(new.gst_bracket_id);
  elsif tg_op = 'INSERT' or new.gst_rate_bp <> old.gst_rate_bp then
    new.gst_bracket_id := (select b.id from hms.gst_brackets b
      where b.retired_at is null and hms.gst_bracket_rate(b.id) = new.gst_rate_bp order by b.created_at, b.id limit 1);
  end if;
  return new;
end $$;
create trigger rooms_rate_and_bracket before insert or update of gst_rate_bp, gst_bracket_id on hms.rooms
  for each row execute function hms.rooms_rate_and_bracket();
