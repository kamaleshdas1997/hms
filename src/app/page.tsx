import { redirect } from "next/navigation";
import { homeFor, requireLogin } from "@/server/request";

export default async function Home() {
  redirect(homeFor(await requireLogin()));
}
