import type { Metadata } from "next";
import Link from "next/link";
import { ResetPasswordForm } from "./reset-password-form";
import { AuthPage, Notice } from "@/components/ui";

export const metadata: Metadata = { title: "Choose a new password" };

export default async function ResetPasswordPage({
  searchParams,
}: {
  searchParams: Promise<{ token_hash?: string }>;
}) {
  const { token_hash: token } = await searchParams;
  return (
    <AuthPage>
      <h1>Choose a new password</h1>
      {token ? (
        <ResetPasswordForm token={token} />
      ) : (
        <Notice tone="error" role="alert">
          This link is not complete. <Link href="/forgot-password">Ask for a new one.</Link>
        </Notice>
      )}
    </AuthPage>
  );
}
