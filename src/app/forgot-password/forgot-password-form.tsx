"use client";

import { useActionState } from "react";
import { requestPasswordResetAction } from "@/app/actions";
import { Field, FormError, SubmitButton } from "@/components/form";
import { Card, Notice } from "@/components/ui";

export function ForgotPasswordForm() {
  const [state, action] = useActionState(requestPasswordResetAction, {});
  // The same answer for every valid email, so it never shows who has a login.
  if (state.done) {
    return (
      <Notice role="status">
        If that email has a login, a link is on its way. It works once and ends after 1 hour.
        Check your spam folder too.
      </Notice>
    );
  }
  return (
    <Card as="form" action={action}>
      <FormError message={state.error} />
      <Field label="Email" name="email" type="email" autoComplete="username" />
      <SubmitButton className="w-full">Send the link</SubmitButton>
    </Card>
  );
}
