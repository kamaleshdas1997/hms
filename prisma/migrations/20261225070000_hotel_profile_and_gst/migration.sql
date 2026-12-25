-- AlterTable
ALTER TABLE "hms"."hotels" ADD COLUMN "address" TEXT,
ADD COLUMN "state" TEXT,
ADD COLUMN "gstin" TEXT,
ADD COLUMN "website" TEXT,
ADD COLUMN "contact_email" TEXT,
ADD COLUMN "currency" TEXT NOT NULL DEFAULT 'INR',
ADD COLUMN "check_in_time" TEXT NOT NULL DEFAULT '14:00',
ADD COLUMN "check_out_time" TEXT NOT NULL DEFAULT '11:00',
ADD COLUMN "gst_registered" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN "prices_include_gst" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "hms"."gst_brackets" (
    "id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "retired_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "gst_brackets_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "hms"."gst_rates" (
    "id" UUID NOT NULL,
    "bracket_id" UUID NOT NULL,
    "rate_bp" INTEGER NOT NULL,
    "effective_from" DATE NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "gst_rates_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "hms"."gst_rule" (
    "id" BOOLEAN NOT NULL DEFAULT true,
    "threshold_paise" BIGINT NOT NULL,
    "below_bracket_id" UUID NOT NULL,
    "above_bracket_id" UUID NOT NULL,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "gst_rule_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "gst_brackets_name_key" ON "hms"."gst_brackets"("name");

-- CreateIndex
CREATE UNIQUE INDEX "gst_rates_bracket_id_effective_from_key" ON "hms"."gst_rates"("bracket_id", "effective_from");

-- AddForeignKey
ALTER TABLE "hms"."gst_rates" ADD CONSTRAINT "gst_rates_bracket_id_fkey" FOREIGN KEY ("bracket_id") REFERENCES "hms"."gst_brackets"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ===========================================================================
-- Written by hand.
-- ===========================================================================

-- --------------------------------------------------------------- hotel profile
alter table hms.hotels add constraint hotels_gstin_format
  check (gstin is null or gstin ~ '^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$');
-- A GST registered hotel must have a GSTIN. A hotel that is not may have none.
alter table hms.hotels add constraint hotels_gstin_when_registered check (not gst_registered or gstin is not null);
alter table hms.hotels add constraint hotels_times check
  (check_in_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' and check_out_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$');
alter table hms.hotels add constraint hotels_currency check (currency ~ '^[A-Z]{3}$');

-- Whoever has the hotel details permission edits the profile of their own hotel.
create policy hotels_edit_profile on hms.hotels for update
  using (id = hms.app_hotel_id() and hms.app_has_permission('hotel.edit'))
  with check (id = hms.app_hotel_id() and hms.app_has_permission('hotel.edit'));
grant update (name, time_zone, address, state, gstin, website, contact_email, currency,
              check_in_time, check_out_time, gst_registered, prices_include_gst)
  on hms.hotels to hms_app;

-- A row policy cannot limit columns, so this does: only the super user changes the status.
create function hms.hotels_guard_status() returns trigger language plpgsql as $$
begin
  if new.status is distinct from old.status and not hms.app_is_super() then
    raise exception 'Only the super user can suspend or open a hotel.' using errcode = '42501';
  end if;
  return new;
end $$;
create trigger hotels_guard_status before update on hms.hotels
  for each row execute function hms.hotels_guard_status();

-- ------------------------------------------------------------------ GST brackets
alter table hms.gst_brackets enable row level security;
alter table hms.gst_rates enable row level security;
alter table hms.gst_rule enable row level security;
alter table hms.gst_rates add constraint gst_rates_range check (rate_bp between 0 and 10000);
alter table hms.gst_rule add constraint gst_rule_single check (id);
alter table hms.gst_rule add constraint gst_rule_threshold check (threshold_paise >= 0);
alter table hms.gst_rule add constraint gst_rule_below_fkey foreign key (below_bracket_id) references hms.gst_brackets (id);
alter table hms.gst_rule add constraint gst_rule_above_fkey foreign key (above_bracket_id) references hms.gst_brackets (id);

-- Everyone logged in reads them (devices keep them). Only the super user changes them.
create policy gst_brackets_read on hms.gst_brackets for select using (true);
create policy gst_rates_read on hms.gst_rates for select using (true);
create policy gst_rule_read on hms.gst_rule for select using (true);
create policy gst_brackets_add on hms.gst_brackets for insert with check (hms.app_is_super());
create policy gst_brackets_change on hms.gst_brackets for update using (hms.app_is_super()) with check (hms.app_is_super());
create policy gst_rates_add on hms.gst_rates for insert with check (hms.app_is_super());
create policy gst_rule_change on hms.gst_rule for update using (hms.app_is_super()) with check (hms.app_is_super());

-- Brackets are retired, never erased. A rate is only ever added, so history stays as it was.
grant select on hms.gst_brackets, hms.gst_rates, hms.gst_rule to hms_app;
grant insert on hms.gst_brackets, hms.gst_rates to hms_app;
grant update (retired_at) on hms.gst_brackets to hms_app;
grant update (threshold_paise, below_bracket_id, above_bracket_id, updated_at) on hms.gst_rule to hms_app;

-- The starting brackets. An accountant must confirm these before launch (see docs/gst.md).
do $$
declare zero uuid := gen_random_uuid(); five uuid := gen_random_uuid(); eighteen uuid := gen_random_uuid();
begin
  insert into hms.gst_brackets (id, name) values (zero, '0%'), (five, '5%'), (eighteen, '18%');
  insert into hms.gst_rates (id, bracket_id, rate_bp, effective_from) values
    (gen_random_uuid(), zero, 0, '2017-07-01'),
    (gen_random_uuid(), five, 500, '2017-07-01'),
    (gen_random_uuid(), eighteen, 1800, '2017-07-01');
  insert into hms.gst_rule (id, threshold_paise, below_bracket_id, above_bracket_id) values (true, 750000, five, eighteen);
end $$;
