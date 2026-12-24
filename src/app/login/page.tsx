import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getActor, homeFor } from "@/server/request";
import { LoginForm } from "./login-form";

export const metadata: Metadata = { title: "Log in" };

export default async function LoginPage() {
  const actor = await getActor();
  if (actor) redirect(homeFor(actor));
  return (
    <main className="narrow">
      <h1>Log in</h1>
      <LoginForm />
    </main>
  );
}
