import type { Metadata } from "next";
import Link from "next/link";
import { mfaState } from "@/server/mfa";
import { getSupabase, homeFor, requireLogin } from "@/server/request";
import { SecurityForms } from "./security-forms";
import { AuthPage } from "@/components/ui";

export const metadata: Metadata = { title: "Two-step login" };

export default async function SecurityPage() {
  const actor = await requireLogin();
  const state = await mfaState(await getSupabase(), actor);
  return (
    <AuthPage>
      <h1>Two-step login</h1>
      <p>
        With two-step login on, logging in needs your password and a 6-digit code from an authenticator app on your phone.
        The offline PIN on a front desk device is not changed by this.
      </p>
      <SecurityForms enabled={state.enabled} recoveryLeft={state.recoveryLeft} />
      <p><Link href={homeFor(actor)}>Back</Link></p>
    </AuthPage>
  );
}
