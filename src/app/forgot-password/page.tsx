import type { Metadata } from "next";
import Link from "next/link";
import { ForgotPasswordForm } from "./forgot-password-form";
import { AuthPage } from "@/components/ui";

export const metadata: Metadata = { title: "Forgot password" };

export default function ForgotPasswordPage() {
  return (
    <AuthPage>
      <h1>Forgot your password?</h1>
      <p>Enter your email. If it has a login, we send a link to choose a new password.</p>
      <ForgotPasswordForm />
      <Link href="/login">Back to log in</Link>
    </AuthPage>
  );
}
