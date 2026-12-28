"use client";

import { useActionState, type ReactNode } from "react";
import type { FormState } from "@/server/request";
import { FormError } from "./form";
import { Card, Notice } from "@/components/ui";

/** A form that runs a server action, shows its error, and says "Saved." when it worked. */
export function ActionForm({
  action, label, children, className, card = false, saved = true,
}: {
  action: (state: FormState<number>, form: FormData) => Promise<FormState<number>>;
  label: string;
  children: ReactNode;
  className?: string;
  /** Draws the form as a panel. */
  card?: boolean;
  saved?: boolean;
}) {
  const [state, run] = useActionState(action, {});
  const body = (
    <>
      <FormError message={state.error} />
      {children}
      {saved && state.done && <Notice role="status">Saved.</Notice>}
    </>
  );
  return card ? (
    <Card as="form" action={run} aria-label={label} className={className}>
      {body}
    </Card>
  ) : (
    <form action={run} aria-label={label} className={className}>
      {body}
    </form>
  );
}
