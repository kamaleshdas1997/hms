
-- CreateTable
CREATE TABLE "hms"."credit_notes" (
    "id" UUID NOT NULL,
    "hotel_id" UUID NOT NULL,
    "bill_id" UUID NOT NULL,
    "number" TEXT NOT NULL,
    "fy" TEXT NOT NULL,
    "seq" INTEGER NOT NULL,
    "reason" TEXT NOT NULL,
    "base_paise" INTEGER NOT NULL,
    "cgst_paise" INTEGER NOT NULL,
    "sgst_paise" INTEGER NOT NULL,
    "total_paise" INTEGER NOT NULL,
    "covers_all" BOOLEAN NOT NULL,
    "snapshot" JSONB NOT NULL,
    "issued_by" UUID NOT NULL,
    "issued_by_name" TEXT NOT NULL,
    "issued_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "credit_notes_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "credit_notes_bill_id_idx" ON "hms"."credit_notes"("bill_id");

-- CreateIndex
CREATE UNIQUE INDEX "credit_notes_hotel_id_number_key" ON "hms"."credit_notes"("hotel_id", "number");

-- CreateIndex
CREATE UNIQUE INDEX "credit_notes_hotel_id_fy_seq_key" ON "hms"."credit_notes"("hotel_id", "fy", "seq");

-- CreateIndex
CREATE UNIQUE INDEX "bills_id_hotel_id_key" ON "hms"."bills"("id", "hotel_id");

-- AddForeignKey
ALTER TABLE "hms"."credit_notes" ADD CONSTRAINT "credit_notes_hotel_id_fkey" FOREIGN KEY ("hotel_id") REFERENCES "hms"."hotels"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "hms"."credit_notes" ADD CONSTRAINT "credit_notes_bill_id_hotel_id_fkey" FOREIGN KEY ("bill_id", "hotel_id") REFERENCES "hms"."bills"("id", "hotel_id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- ===========================================================================
-- Written by hand.
-- ===========================================================================
alter table hms.bills drop constraint bills_status;
alter table hms.bills add constraint bills_status check (status in ('draft', 'issued', 'void', 'cancelled'));

alter table hms.credit_notes add constraint credit_notes_number_shape check (number ~ '^CN-[0-9]{4}-[0-9]{6}$' and length(number) <= 16);
alter table hms.credit_notes add constraint credit_notes_amounts check
  (base_paise >= 0 and cgst_paise >= 0 and sgst_paise >= 0 and total_paise > 0 and total_paise = base_paise + cgst_paise + sgst_paise);
alter table hms.credit_notes add constraint credit_notes_reason check (length(btrim(reason)) > 0);

-- Credit notes only follow an issued bill, and never add up to more than it.
create function hms.credit_note_within_bill() returns trigger language plpgsql set search_path = '' as $$
declare billed integer; used integer;
begin
  select (snapshot -> 'totals' ->> 'totalPaise')::integer into billed from hms.bills where id = new.bill_id and status = 'issued';
  if billed is null then raise exception 'A credit note needs an issued bill.' using errcode = '23514'; end if;
  select coalesce(sum(total_paise), 0) into used from hms.credit_notes where bill_id = new.bill_id;
  if used + new.total_paise > billed then
    raise exception 'Credit notes cannot add up to more than the bill.' using errcode = '23514';
  end if;
  return new;
end $$;
create trigger credit_note_within_bill before insert on hms.credit_notes for each row execute function hms.credit_note_within_bill();

alter table hms.credit_notes enable row level security;
create policy credit_notes_read on hms.credit_notes for select using (hms.app_can_access(hotel_id));
create policy credit_notes_add on hms.credit_notes for insert
  with check (hms.app_can_access(hotel_id) and hms.app_has_permission('bill.credit_note'));
-- Only grows: no update and no delete for the app.
grant select, insert on hms.credit_notes to hms_app;

-- An issued bill stays as issued. The one change allowed is to mark it cancelled once credit notes cover all of it, which
-- frees the stay for a corrected bill.
create or replace function hms.bills_issued_are_final() returns trigger language plpgsql set search_path = '' as $$
declare same_but_status boolean;
begin
  if old.status in ('issued', 'cancelled') then
    same_but_status :=
      (to_jsonb(new) - array['updated_at', 'status', 'gst_check', 'gst_difference', 'issue_note'])
        is not distinct from (to_jsonb(old) - array['updated_at', 'status', 'gst_check', 'gst_difference', 'issue_note']);
    if not same_but_status then
      raise exception 'An issued bill cannot be changed. Cancel it with a credit note.' using errcode = '23514';
    end if;
    if new.status is distinct from old.status then
      if not (old.status = 'issued' and new.status = 'cancelled') then
        raise exception 'An issued bill cannot be changed. Cancel it with a credit note.' using errcode = '23514';
      end if;
      if coalesce((select sum(total_paise) from hms.credit_notes where bill_id = old.id), 0)
         < (old.snapshot -> 'totals' ->> 'totalPaise')::integer then
        raise exception 'A bill is cancelled only when credit notes cover all of it.' using errcode = '23514';
      end if;
    end if;
  end if;
  return new;
end $$;
