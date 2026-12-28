"use client";

import { useActionState } from "react";
import { setRetentionAction } from "@/app/actions";
import { useSavedToast } from "@/components/use-saved-toast";
import { Field, FormError, SubmitButton } from "@/components/form";
import { RETENTION_OFF_WARNING } from "@/shared/retention";
import { Card, Notice } from "@/components/ui";

export function RetentionSetting({ days }: { days: number | null }) {
  const [state, action] = useActionState(setRetentionAction, {});
  useSavedToast(state.done);
  return (
    <Card as="section" aria-label="ID photo retention">
      <h2>ID photo retention</h2>
      {days === null && <Notice role="alert">{RETENTION_OFF_WARNING}</Notice>}
      <form action={action}>
        <FormError message={state.error} />
        <Field
          label="Days to keep ID photos after checkout"
          name="days"
          type="number"
          min={1}
          max={3650}
          defaultValue={days ?? ""}
          hint="Leave empty to switch automatic deletion off. Photos are erased from storage every day once the period has passed. Guest and booking records stay."
        />
        <SubmitButton>Save retention period</SubmitButton>
      </form>
    </Card>
  );
}
