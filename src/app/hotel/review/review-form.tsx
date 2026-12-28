"use client";

import { useActionState } from "react";
import { reviewHeldAction } from "@/app/actions";
import { FormError } from "@/components/form";
import { Button } from "@/components/ui";

export function ReviewForm({ changeId }: { changeId: string }) {
  const [state, action] = useActionState(reviewHeldAction, {});
  return (
    <form action={action}>
      <FormError message={state.error} />
      <input type="hidden" name="changeId" value={changeId} />
      <Button type="submit" name="decision" value="approved">Approve</Button>{" "}
      <Button variant="secondary" type="submit" name="decision" value="discarded">Discard</Button>
    </form>
  );
}
