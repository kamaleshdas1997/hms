-- CreateTable
CREATE TABLE "hms"."room_status" (
    "room_id" UUID NOT NULL,
    "hotel_id" UUID NOT NULL,
    "status" TEXT NOT NULL,
    "note" TEXT NOT NULL DEFAULT '',
    "repair_from" DATE,
    "repair_to" DATE,
    "changed_at" TIMESTAMPTZ(6) NOT NULL,
    "changed_by" UUID NOT NULL,

    CONSTRAINT "room_status_pkey" PRIMARY KEY ("room_id")
);

-- AddForeignKey
ALTER TABLE "hms"."room_status" ADD CONSTRAINT "room_status_hotel_id_fkey" FOREIGN KEY ("hotel_id") REFERENCES "hms"."hotels"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "hms"."room_status" ADD CONSTRAINT "room_status_room_id_hotel_id_fkey" FOREIGN KEY ("room_id", "hotel_id") REFERENCES "hms"."rooms"("id", "hotel_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ===========================================================================
-- Written by hand.
-- ===========================================================================
alter table hms.room_status add constraint room_status_status check (status in ('clean', 'dirty', 'repair'));
alter table hms.room_status add constraint room_status_repair check
  ((status = 'repair' and repair_from is not null and repair_to is not null and repair_to > repair_from)
   or (status <> 'repair' and repair_from is null and repair_to is null));

alter table hms.room_status enable row level security;
create policy room_status_read on hms.room_status for select using (hms.app_can_access(hotel_id));
-- Staff with the room status permission change it, and checking a guest out turns the room dirty, which a booking editor may do.
create policy room_status_add on hms.room_status for insert
  with check (hms.app_can_access(hotel_id) and (hms.app_has_permission('room.status') or hms.app_has_permission('booking.edit')));
create policy room_status_change on hms.room_status for update
  using (hms.app_can_access(hotel_id) and (hms.app_has_permission('room.status') or hms.app_has_permission('booking.edit')))
  with check (hms.app_can_access(hotel_id) and (hms.app_has_permission('room.status') or hms.app_has_permission('booking.edit')));

grant select, insert on hms.room_status to hms_app;
grant update (status, note, repair_from, repair_to, changed_at, changed_by) on hms.room_status to hms_app;
