-- CreateIndex
CREATE UNIQUE INDEX "room_status_room_id_hotel_id_key" ON "hms"."room_status"("room_id", "hotel_id");
