-- CreateTable
CREATE TABLE "hms"."sync_changes" (
    "id" UUID NOT NULL,
    "hotel_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "device_id" UUID NOT NULL,
    "table_name" TEXT NOT NULL,
    "record_id" TEXT NOT NULL,
    "op" TEXT NOT NULL,
    "payload" JSONB,
    "device_time" TIMESTAMPTZ(6) NOT NULL,
    "sent_at" TIMESTAMPTZ(6) NOT NULL,
    "received_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "status" TEXT NOT NULL,
    "reason" TEXT,

    CONSTRAINT "sync_changes_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "sync_changes_hotel_id_received_at_idx" ON "hms"."sync_changes"("hotel_id", "received_at");

-- AddForeignKey
ALTER TABLE "hms"."sync_changes" ADD CONSTRAINT "sync_changes_hotel_id_fkey" FOREIGN KEY ("hotel_id") REFERENCES "hms"."hotels"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "hms"."sync_changes" ADD CONSTRAINT "sync_changes_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "hms"."users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Written by hand: what a change may be, and who can see it.
alter table hms.sync_changes add constraint sync_changes_op check (op in ('put', 'delete'));
alter table hms.sync_changes add constraint sync_changes_status check (status in ('applied', 'rejected'));
alter table hms.sync_changes enable row level security;

create policy sync_read on hms.sync_changes for select using (hms.app_can_access(hotel_id));
create policy sync_add on hms.sync_changes for insert
  with check (hms.app_can_access(hotel_id) and user_id = hms.app_user_id());

-- Rows are never changed or deleted.
grant select, insert on hms.sync_changes to hms_app;
