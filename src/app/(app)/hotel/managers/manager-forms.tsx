"use client";

import { useActionState, useState } from "react";
import { addManagerAction, removeManagerAction } from "@/app/actions";
import { Field, FormError, SubmitButton, TemporaryPassword } from "@/components/form";
import { Button, Card, ConfirmDialog } from "@/components/ui";

export function AddManagerForm() {
  const [state, action] = useActionState(addManagerAction, {});
  return (
    <>
      {state.done && (
        <Card as="section" role="status">
          <h3>Manager added</h3>
          {state.done.temporaryPassword ? (
            <TemporaryPassword email={state.done.email} password={state.done.temporaryPassword} />
          ) : (
            <p>{state.done.email} worked here before and can log in with their old password.</p>
          )}
        </Card>
      )}
      <Card as="form" action={action}>
        <FormError message={state.error} />
        <Field label="Name" name="name" />
        <Field label="Email" name="email" type="email" />
        <SubmitButton>Add manager</SubmitButton>
      </Card>
    </>
  );
}

export function RemoveManagerForm({ userId, name }: { userId: string; name: string }) {
  const [state, action] = useActionState(removeManagerAction, {});
  return (
    <form action={action}>
      <FormError message={state.error} />
      <input type="hidden" name="userId" value={userId} />
      <ConfirmDialog
        danger
        trigger={<Button variant="secondary" type="button" aria-label={`Remove ${name}`}>Remove</Button>}
        title={`Remove ${name}?`}
        description={`${name} will lose access right away. Their past work stays in the records.`}
        confirmLabel="Remove manager"
        onConfirm={() => (document.getElementById(`remove-${userId}`) as HTMLButtonElement | null)?.click()}
      />
      <button id={`remove-${userId}`} type="submit" hidden />
    </form>
  );
}
