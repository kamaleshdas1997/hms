"use client";

import Link from "next/link";
import { useActionState } from "react";
import { resetPasswordAction } from "@/app/actions";
import { Field, FormError, SubmitButton } from "@/components/form";
import { PASSWORD_RULE } from "@/shared/validation";

export function ResetPasswordForm({ token }: { token: string }) {
  const [state, action] = useActionState(resetPasswordAction, {});
  return (
    <form action={action} className="card">
      <FormError message={state.error} />
      <input type="hidden" name="token" value={token} />
      <Field label="New password" name="next" type="password" autoComplete="new-password" hint={PASSWORD_RULE} />
      <Field label="Repeat new password" name="repeat" type="password" autoComplete="new-password" />
      <SubmitButton>Save password</SubmitButton>
      {state.error?.includes("Ask for a new") && (
        <p>
          <Link href="/forgot-password">Ask for a new link</Link>
        </p>
      )}
    </form>
  );
}
