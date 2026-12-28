import type { Metadata } from "next";
import Link from "next/link";
import { logOutAction } from "@/app/actions";
import { SubmitButton } from "@/components/form";
import { homeFor, requireLogin } from "@/server/request";
import { ChangePasswordForm } from "./change-password-form";
import { AuthPage } from "@/components/ui";

export const metadata: Metadata = { title: "Change password" };

export default async function ChangePasswordPage() {
  const actor = await requireLogin();
  return (
    <AuthPage>
      <h1>{actor.mustChangePassword ? "Choose your own password" : "Change password"}</h1>
      {actor.mustChangePassword && (
        <p>You logged in with a temporary password. Replace it to continue.</p>
      )}
      <ChangePasswordForm email={actor.email} />
      {actor.mustChangePassword ? (
        <form action={logOutAction}>
          <SubmitButton variant="secondary">Log out</SubmitButton>
        </form>
      ) : (
        <Link href={homeFor(actor)}>Back</Link>
      )}
    </AuthPage>
  );
}
