-- CreateTable
CREATE TABLE "hms"."room_types" (
    "id" UUID NOT NULL,
    "hotel_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "name_key" TEXT NOT NULL,
    "default_price_paise" INTEGER,
    "hidden_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "room_types_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "hms"."rooms" (
    "id" UUID NOT NULL,
    "hotel_id" UUID NOT NULL,
    "number" TEXT NOT NULL,
    "number_key" TEXT NOT NULL,
    "room_type_id" UUID NOT NULL,
    "price_paise" INTEGER NOT NULL,
    "gst_bracket_id" UUID NOT NULL,
    "check_in_time" TEXT,
    "check_out_time" TEXT,
    "hidden_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "rooms_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "hms"."room_deductions" (
    "id" UUID NOT NULL,
    "hotel_id" UUID NOT NULL,
    "room_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "value" INTEGER NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "room_deductions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "room_types_hotel_id_name_key_key" ON "hms"."room_types"("hotel_id", "name_key");

-- CreateIndex
CREATE UNIQUE INDEX "room_types_id_hotel_id_key" ON "hms"."room_types"("id", "hotel_id");

-- CreateIndex
CREATE UNIQUE INDEX "rooms_hotel_id_number_key_key" ON "hms"."rooms"("hotel_id", "number_key");

-- CreateIndex
CREATE UNIQUE INDEX "rooms_id_hotel_id_key" ON "hms"."rooms"("id", "hotel_id");

-- AddForeignKey
ALTER TABLE "hms"."room_types" ADD CONSTRAINT "room_types_hotel_id_fkey" FOREIGN KEY ("hotel_id") REFERENCES "hms"."hotels"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "hms"."rooms" ADD CONSTRAINT "rooms_hotel_id_fkey" FOREIGN KEY ("hotel_id") REFERENCES "hms"."hotels"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "hms"."rooms" ADD CONSTRAINT "rooms_room_type_id_hotel_id_fkey" FOREIGN KEY ("room_type_id", "hotel_id") REFERENCES "hms"."room_types"("id", "hotel_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "hms"."rooms" ADD CONSTRAINT "rooms_gst_bracket_id_fkey" FOREIGN KEY ("gst_bracket_id") REFERENCES "hms"."gst_brackets"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "hms"."room_deductions" ADD CONSTRAINT "room_deductions_hotel_id_fkey" FOREIGN KEY ("hotel_id") REFERENCES "hms"."hotels"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "hms"."room_deductions" ADD CONSTRAINT "room_deductions_room_id_hotel_id_fkey" FOREIGN KEY ("room_id", "hotel_id") REFERENCES "hms"."rooms"("id", "hotel_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ===========================================================================
-- Written by hand.
-- ===========================================================================
alter table hms.room_types add constraint room_types_price check (default_price_paise is null or default_price_paise between 0 and 1000000000);
alter table hms.rooms add constraint rooms_price check (price_paise between 0 and 1000000000);
alter table hms.rooms add constraint rooms_times check
  ((check_in_time is null or check_in_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$')
   and (check_out_time is null or check_out_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'));
alter table hms.room_deductions add constraint room_deductions_kind check
  ((kind = 'percent' and value between 0 and 10000) or (kind = 'fixed' and value between 0 and 1000000000));

alter table hms.room_types enable row level security;
alter table hms.rooms enable row level security;
alter table hms.room_deductions enable row level security;

-- Everyone who works in the hotel reads them. Changing them needs the room and price permission.
create policy room_types_read on hms.room_types for select using (hms.app_can_access(hotel_id));
create policy rooms_read on hms.rooms for select using (hms.app_can_access(hotel_id));
create policy room_deductions_read on hms.room_deductions for select using (hms.app_can_access(hotel_id));

create policy room_types_add on hms.room_types for insert
  with check (hms.app_can_access(hotel_id) and hms.app_has_permission('room.edit'));
create policy room_types_change on hms.room_types for update
  using (hms.app_can_access(hotel_id) and hms.app_has_permission('room.edit'))
  with check (hms.app_can_access(hotel_id) and hms.app_has_permission('room.edit'));
create policy rooms_add on hms.rooms for insert
  with check (hms.app_can_access(hotel_id) and hms.app_has_permission('room.edit'));
create policy rooms_change on hms.rooms for update
  using (hms.app_can_access(hotel_id) and hms.app_has_permission('room.edit'))
  with check (hms.app_can_access(hotel_id) and hms.app_has_permission('room.edit'));
create policy room_deductions_add on hms.room_deductions for insert
  with check (hms.app_can_access(hotel_id) and hms.app_has_permission('room.edit'));
create policy room_deductions_remove on hms.room_deductions for delete
  using (hms.app_can_access(hotel_id) and hms.app_has_permission('room.edit'));

-- Rooms and types are hidden, never erased. A deduction is a setting, so it can be removed.
grant select, insert on hms.room_types, hms.rooms, hms.room_deductions to hms_app;
grant update (name, name_key, default_price_paise, hidden_at, updated_at) on hms.room_types to hms_app;
grant update (number, number_key, room_type_id, price_paise, gst_bracket_id, check_in_time, check_out_time, hidden_at, updated_at)
  on hms.rooms to hms_app;
grant delete on hms.room_deductions to hms_app;
