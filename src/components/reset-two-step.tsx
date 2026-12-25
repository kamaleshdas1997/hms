"use client";

import { useActionState, useState } from "react";
import { resetMfaAction } from "@/app/actions";
import { FormError, SubmitButton } from "@/components/form";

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
            <SubmitButton className="danger">Reset two-step login</SubmitButton>{" "}
            <button type="button" className="secondary" onClick={() => setAsking(null)}>Keep</button>
          </form>
        ) : (
          <button key={p.id} className="secondary" onClick={() => setAsking(p.id)} aria-label={`Reset two-step login for ${p.name}`}>
            Reset two-step login
          </button>
        ),
      )}
    </div>
  );
}
