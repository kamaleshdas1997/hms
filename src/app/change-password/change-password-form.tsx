"use client";

import { useActionState } from "react";
import { changePasswordAction } from "@/app/actions";
import { Field, FormError, SubmitButton } from "@/components/form";
import { PASSWORD_RULE } from "@/shared/validation";
import { Card } from "@/components/ui";

export function ChangePasswordForm({ email }: { email: string }) {
  const [state, action] = useActionState(changePasswordAction, {});
  return (
    <Card as="form" action={action}>
      <FormError message={state.error} />
      {/* Lets password managers save the new password under the right account. */}
      <input type="hidden" name="username" autoComplete="username" value={email} readOnly />
      <Field label="Current password" name="current" type="password" autoComplete="current-password" />
      <Field label="New password" name="next" type="password" autoComplete="new-password" hint={PASSWORD_RULE} />
      <Field label="Repeat new password" name="repeat" type="password" autoComplete="new-password" />
      <SubmitButton className="w-full">Save password</SubmitButton>
    </Card>
  );
}
