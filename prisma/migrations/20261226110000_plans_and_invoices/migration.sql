-- AlterTable
ALTER TABLE "hms"."plans" ADD COLUMN     "features" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];

-- AlterTable
ALTER TABLE "hms"."subscriptions" ADD COLUMN     "ends_at" TIMESTAMPTZ(6),
ADD COLUMN     "price_override_paise" INTEGER,
ADD COLUMN     "report_months_override" INTEGER,
ADD COLUMN     "room_limit_override" INTEGER,
ADD COLUMN     "staff_limit_override" INTEGER;

-- CreateTable
CREATE TABLE "hms"."subscription_changes" (
    "id" UUID NOT NULL,
    "hotel_id" UUID NOT NULL,
    "plan_code" TEXT NOT NULL,
    "starts_on" DATE NOT NULL,
    "ends_on" DATE,
    "terms" JSONB NOT NULL,
    "note" TEXT NOT NULL DEFAULT '',
    "changed_by" UUID NOT NULL,
    "changed_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "subscription_changes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "hms"."invoices" (
    "id" UUID NOT NULL,
    "hotel_id" UUID NOT NULL,
    "plan_code" TEXT NOT NULL,
    "period_start" DATE NOT NULL,
    "period_end" DATE NOT NULL,
    "amount_paise" INTEGER NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'due',
    "paid_on" DATE,
    "paid_note" TEXT NOT NULL DEFAULT '',
    "gateway" TEXT,
    "gateway_ref" TEXT,
    "created_by" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "invoices_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "subscription_changes_hotel_id_changed_at_idx" ON "hms"."subscription_changes"("hotel_id", "changed_at");

-- CreateIndex
CREATE INDEX "invoices_hotel_id_period_start_idx" ON "hms"."invoices"("hotel_id", "period_start");

-- AddForeignKey
ALTER TABLE "hms"."subscription_changes" ADD CONSTRAINT "subscription_changes_hotel_id_fkey" FOREIGN KEY ("hotel_id") REFERENCES "hms"."hotels"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "hms"."subscription_changes" ADD CONSTRAINT "subscription_changes_plan_code_fkey" FOREIGN KEY ("plan_code") REFERENCES "hms"."plans"("code") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "hms"."invoices" ADD CONSTRAINT "invoices_hotel_id_fkey" FOREIGN KEY ("hotel_id") REFERENCES "hms"."hotels"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "hms"."invoices" ADD CONSTRAINT "invoices_plan_code_fkey" FOREIGN KEY ("plan_code") REFERENCES "hms"."plans"("code") ON DELETE RESTRICT ON UPDATE CASCADE;


-- ===========================================================================
-- Written by hand.
-- ===========================================================================
alter table hms.plans
  add constraint plans_name check (length(btrim(name)) between 1 and 40),
  add constraint plans_features check (features <@ array['csv_export']::text[]);
alter table hms.subscriptions
  add constraint subscriptions_overrides check
    (price_override_paise >= 0 and room_limit_override > 0 and staff_limit_override > 0 and report_months_override > 0),
  add constraint subscriptions_end check (ends_at is null or ends_at > started_at);
alter table hms.subscription_changes
  add constraint subscription_changes_dates check (ends_on is null or ends_on >= starts_on);
alter table hms.invoices
  add constraint invoices_status check (status in ('due', 'paid', 'void')),
  add constraint invoices_amount check (amount_paise >= 0),
  add constraint invoices_period check (period_end >= period_start),
  add constraint invoices_paid check ((status = 'paid') = (paid_on is not null));

-- The plans: the starting data now says which plans can export (#49, #51).
update hms.plans set features = array['csv_export'] where code in ('growth', 'pro', 'enterprise');

alter table hms.subscription_changes enable row level security;
alter table hms.invoices enable row level security;

-- Plans and subscriptions are the super user's to change. A hotel's owner can read its own plan, history and invoices.
create policy plans_change on hms.plans for update using (hms.app_is_super()) with check (hms.app_is_super());
create policy subscriptions_change on hms.subscriptions for update using (hms.app_is_super()) with check (hms.app_is_super());

create policy subscription_changes_read on hms.subscription_changes for select
  using (hms.app_is_super() or (hms.app_can_access(hotel_id) and hms.app_has_permission('report.view')));
create policy subscription_changes_add on hms.subscription_changes for insert with check (hms.app_is_super());
create policy invoices_read on hms.invoices for select
  using (hms.app_is_super() or (hms.app_can_access(hotel_id) and hms.app_has_permission('report.view')));
create policy invoices_add on hms.invoices for insert with check (hms.app_is_super());
create policy invoices_change on hms.invoices for update using (hms.app_is_super()) with check (hms.app_is_super());

grant update (name, price_paise, trial_days, room_limit, staff_limit, report_months, features) on hms.plans to hms_app;
grant update (plan_code, started_at, trial_ends_at, ends_at, price_override_paise, room_limit_override, staff_limit_override, report_months_override) on hms.subscriptions to hms_app;
grant select, insert on hms.subscription_changes, hms.invoices to hms_app;
-- A paid invoice is not edited again, and an invoice's amount and period never change after it is made.
grant update (status, paid_on, paid_note, gateway, gateway_ref, updated_at) on hms.invoices to hms_app;
