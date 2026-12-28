import { redirect } from "next/navigation";

/** Room types now live on the Rooms page. */
export default function RoomTypesPage() {
  redirect("/hotel/rooms");
}
