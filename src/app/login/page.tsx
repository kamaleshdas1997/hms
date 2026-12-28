import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getActor, homeFor } from "@/server/request";
import { LoginForm } from "./login-form";
import { AuthPage, Notice } from "@/components/ui";

export const metadata: Metadata = { title: "Log in" };

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ reset?: string }>;
}) {
  const { reset } = await searchParams;
  const actor = await getActor();
  if (actor) redirect(homeFor(actor));
  return (
    <AuthPage>
      <h1>Log in</h1>
      {reset && (
        <Notice role="status">
          Your password is changed. Log in with the new one.
        </Notice>
      )}
      <LoginForm />
    </AuthPage>
  );
}
