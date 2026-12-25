"use client";

import { useActionState, type ReactNode } from "react";
import type { FormState } from "@/server/request";
import { FormError } from "./form";

/** A form that runs a server action, shows its error, and says "Saved." when it worked. */
export function ActionForm({
  action, label, children, className, saved = true,
}: {
  action: (state: FormState<number>, form: FormData) => Promise<FormState<number>>;
  label: string;
  children: ReactNode;
  className?: string;
  saved?: boolean;
}) {
  const [state, run] = useActionState(action, {});
  return (
    <form action={run} aria-label={label} className={className}>
      <FormError message={state.error} />
      {children}
      {saved && state.done && <p className="notice" role="status">Saved.</p>}
    </form>
  );
}
