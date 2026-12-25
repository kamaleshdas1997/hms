-- A year of a big hotel is tens of thousands of rows, and the row-level policy ran two
-- lookups for every one of them. The same check, written so that the database works out
-- the person and hotel once for the whole query instead of once for each row.
-- The rule itself is not changed: a row is visible when it is of the selected hotel and
-- the person is a member of it (or a support user).

create function hms.app_access_ok() returns boolean
  language sql stable security definer set search_path = '' as $$
  select hms.app_hotel_role() is not null or hms.app_is_super() $$;

grant execute on function hms.app_access_ok() to hms_app;

do $$
declare
  p record;
  old_call constant text := '(hms\.)?app_can_access\(hotel_id\)';
  new_call constant text := '(hotel_id = (select hms.app_hotel_id()) and (select hms.app_access_ok()))';
  clause text;
begin
  for p in
    select schemaname, tablename, policyname, qual, with_check
    from pg_policies
    where schemaname = 'hms' and (qual ~ old_call or with_check ~ old_call)
  loop
    clause := '';
    if p.qual is not null then
      clause := clause || ' using (' || regexp_replace(p.qual, old_call, new_call, 'g') || ')';
    end if;
    if p.with_check is not null then
      clause := clause || ' with check (' || regexp_replace(p.with_check, old_call, new_call, 'g') || ')';
    end if;
    execute format('alter policy %I on %I.%I%s', p.policyname, p.schemaname, p.tablename, clause);
  end loop;
end $$;
