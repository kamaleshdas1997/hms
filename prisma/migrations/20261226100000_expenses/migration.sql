-- CreateTable
CREATE TABLE "hms"."expense_categories" (
    "id" UUID NOT NULL,
    "hotel_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "name_key" TEXT NOT NULL,
    "hidden_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "expense_categories_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "hms"."expenses" (
    "id" UUID NOT NULL,
    "hotel_id" UUID NOT NULL,
    "category_id" UUID NOT NULL,
    "spent_on" DATE NOT NULL,
    "amount_paise" INTEGER NOT NULL,
    "note" TEXT NOT NULL DEFAULT '',
    "hidden_at" TIMESTAMPTZ(6),
    "created_by" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "expenses_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "expense_categories_hotel_id_name_key_key" ON "hms"."expense_categories"("hotel_id", "name_key");

-- CreateIndex
CREATE UNIQUE INDEX "expense_categories_id_hotel_id_key" ON "hms"."expense_categories"("id", "hotel_id");

-- CreateIndex
CREATE INDEX "expenses_hotel_id_spent_on_idx" ON "hms"."expenses"("hotel_id", "spent_on");

-- AddForeignKey
ALTER TABLE "hms"."expense_categories" ADD CONSTRAINT "expense_categories_hotel_id_fkey" FOREIGN KEY ("hotel_id") REFERENCES "hms"."hotels"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "hms"."expenses" ADD CONSTRAINT "expenses_hotel_id_fkey" FOREIGN KEY ("hotel_id") REFERENCES "hms"."hotels"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "hms"."expenses" ADD CONSTRAINT "expenses_category_id_hotel_id_fkey" FOREIGN KEY ("category_id", "hotel_id") REFERENCES "hms"."expense_categories"("id", "hotel_id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- ===========================================================================
-- Written by hand. Running costs are the owner's alone: the policies use the
-- report permission, which only the owner can hold.
-- ===========================================================================
alter table hms.expense_categories add constraint expense_categories_name check (length(btrim(name)) between 1 and 60);
alter table hms.expenses add constraint expenses_amount check (amount_paise > 0 and amount_paise <= 100000000000);
alter table hms.expenses add constraint expenses_note check (length(note) <= 500);

alter table hms.expense_categories enable row level security;
alter table hms.expenses enable row level security;

create policy expense_categories_read on hms.expense_categories for select
  using (hms.app_can_access(hotel_id) and hms.app_has_permission('report.view'));
create policy expense_categories_add on hms.expense_categories for insert
  with check (hms.app_can_access(hotel_id) and hms.app_has_permission('report.view'));
create policy expense_categories_change on hms.expense_categories for update
  using (hms.app_can_access(hotel_id) and hms.app_has_permission('report.view'))
  with check (hms.app_can_access(hotel_id) and hms.app_has_permission('report.view'));

create policy expenses_read on hms.expenses for select
  using (hms.app_can_access(hotel_id) and hms.app_has_permission('report.view'));
create policy expenses_add on hms.expenses for insert
  with check (hms.app_can_access(hotel_id) and hms.app_has_permission('report.view'));
create policy expenses_change on hms.expenses for update
  using (hms.app_can_access(hotel_id) and hms.app_has_permission('report.view'))
  with check (hms.app_can_access(hotel_id) and hms.app_has_permission('report.view'));

-- No delete: an expense is hidden, and what it was is kept in the audit log.
grant select, insert on hms.expense_categories, hms.expenses to hms_app;
grant update (name, name_key, hidden_at) on hms.expense_categories to hms_app;
grant update (category_id, spent_on, amount_paise, note, hidden_at, updated_at) on hms.expenses to hms_app;
