"use client";

import { useActionState } from "react";
import { reviewHeldAction } from "@/app/actions";
import { FormError } from "@/components/form";

export function ReviewForm({ changeId }: { changeId: string }) {
  const [state, action] = useActionState(reviewHeldAction, {});
  return (
    <form action={action}>
      <FormError message={state.error} />
      <input type="hidden" name="changeId" value={changeId} />
      <button type="submit" name="decision" value="approved">Approve</button>{" "}
      <button type="submit" name="decision" value="discarded" className="secondary">Discard</button>
    </form>
  );
}
