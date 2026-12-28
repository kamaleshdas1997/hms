"use client";

import { useActionState, useEffect, type ReactNode } from "react";
import { toast } from "sonner";
import type { FormState } from "@/server/request";
import { FormError } from "./form";
import { Card } from "@/components/ui";

/** A form that runs a server action, shows its error, and shows a "Saved." message when it worked. */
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
  useEffect(() => {
    if (saved && state.done) toast.success("Saved.");
  }, [saved, state.done]);
  const body = (
    <>
      <FormError message={state.error} />
      {children}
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
