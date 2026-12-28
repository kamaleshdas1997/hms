"use client";

import { useActionState, useState } from "react";
import { resetMfaAction } from "@/app/actions";
import { FormError, SubmitButton } from "@/components/form";
import { Button } from "@/components/ui";

/** For a person who lost their phone: removes their two-step login so that they can log in with the password and set it up again. */
export function ResetTwoStep({ people }: { people: { id: string; name: string; hasTwoStep: boolean }[] }) {
  const [state, action] = useActionState(resetMfaAction, {});
  const [asking, setAsking] = useState<string | null>(null);
  const withTwoStep = people.filter((p) => p.hasTwoStep);
  if (withTwoStep.length === 0) return null;
  return (
    <div>
      {state.done && <p role="status">Two-step login was reset.</p>}
      {withTwoStep.map((p) =>
        asking === p.id ? (
          <form key={p.id} action={action} aria-label={`Reset two-step login for ${p.name}`}>
            <FormError message={state.error} />
            <input type="hidden" name="userId" value={p.id} />
            <p>{p.name} will log in with only a password until they set it up again. This is logged.</p>
            <SubmitButton variant="danger">Reset two-step login</SubmitButton>{" "}
            <Button variant="secondary" type="button" onClick={() => setAsking(null)}>Keep</Button>
          </form>
        ) : (
          <Button variant="secondary" key={p.id} onClick={() => setAsking(p.id)} aria-label={`Reset two-step login for ${p.name}`}>
            Reset two-step login
          </Button>
        ),
      )}
    </div>
  );
}
