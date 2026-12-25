-- AlterTable
ALTER TABLE "hms"."bills" ADD COLUMN     "fy" TEXT,
ADD COLUMN     "gst_check" TEXT,
ADD COLUMN     "gst_difference" JSONB,
ADD COLUMN     "issue_note" TEXT NOT NULL DEFAULT '',
ADD COLUMN     "issued_at" TIMESTAMPTZ(6),
ADD COLUMN     "issued_by" UUID,
ADD COLUMN     "issued_by_name" TEXT NOT NULL DEFAULT '',
ADD COLUMN     "issued_on_device" UUID,
ADD COLUMN     "number" TEXT,
ADD COLUMN     "seq" INTEGER,
ADD COLUMN     "series" TEXT,
ADD COLUMN     "snapshot" JSONB;

-- AlterTable
ALTER TABLE "hms"."devices" ADD COLUMN     "bill_series" TEXT;

-- AlterTable
ALTER TABLE "hms"."hotels" ADD COLUMN     "next_bill_series" INTEGER NOT NULL DEFAULT 1;

-- ===========================================================================
-- Written by hand.
-- ===========================================================================

-- 1 -> A, 26 -> Z, 27 -> AA, ... up to ZZZ: short enough to keep a bill number within 16 characters.
create function hms.series_name(n integer) returns text language plpgsql immutable set search_path = '' as $$
declare s text := ''; m integer := n;
begin
  if n < 1 or n > 18278 then raise exception 'This hotel has used all its bill series.'; end if;
  while m > 0 loop
    m := m - 1;
    s := chr(65 + (m % 26)) || s;
    m := m / 26;
  end loop;
  return s;
end $$;

-- Gives the next series of a hotel. The counter only grows, so a series is never given twice, even to a device that was removed.
create function hms.allocate_bill_series(hotel uuid) returns text
  language plpgsql security definer set search_path = '' as $$
declare n integer;
begin
  if not hms.app_can_access(hotel) then raise exception 'Not allowed.' using errcode = '42501'; end if;
  update hms.hotels set next_bill_series = next_bill_series + 1 where id = hotel returning next_bill_series - 1 into n;
  return hms.series_name(n);
end $$;

-- Devices registered before this existed get a series, oldest first.
with ranked as (
  select id, row_number() over (partition by hotel_id order by registered_at, id) as n from hms.devices
)
update hms.devices d set bill_series = hms.series_name(r.n::integer) from ranked r where d.id = r.id;
update hms.hotels h set next_bill_series = (select count(*) from hms.devices d where d.hotel_id = h.id)::integer + 1;

create unique index devices_bill_series_key on hms.devices (hotel_id, bill_series) where bill_series is not null;

alter table hms.bills add constraint bills_number_shape check
  (number is null or (length(number) <= 16 and number ~ '^[A-Z]{1,3}-[0-9]{4}-[0-9]{6}$'));
alter table hms.bills add constraint bills_issued_has_number check
  (status <> 'issued' or (number is not null and series is not null and fy is not null and seq is not null and issued_at is not null and snapshot is not null));
alter table hms.bills add constraint bills_gst_check check (gst_check is null or gst_check in ('ok', 'differs'));

-- A number is used once in a hotel, and a series restarts at 1 each financial year.
create unique index bills_number_key on hms.bills (hotel_id, number) where number is not null;
create unique index bills_series_serial_key on hms.bills (hotel_id, series, fy, seq) where number is not null;

-- An issued bill is final: only the server's own check of it, and a note, may be added afterwards.
create function hms.bills_issued_are_final() returns trigger language plpgsql set search_path = '' as $$
begin
  if old.status = 'issued' and
     (to_jsonb(new) - array['updated_at', 'gst_check', 'gst_difference', 'issue_note'])
       is distinct from (to_jsonb(old) - array['updated_at', 'gst_check', 'gst_difference', 'issue_note']) then
    raise exception 'An issued bill cannot be changed. Cancel it with a credit note.' using errcode = '23514';
  end if;
  return new;
end $$;
create trigger bills_issued_are_final before update on hms.bills for each row execute function hms.bills_issued_are_final();

grant update (number, series, fy, seq, issued_at, issued_by, issued_by_name, issued_on_device, snapshot, gst_check, gst_difference, issue_note) on hms.bills to hms_app;
