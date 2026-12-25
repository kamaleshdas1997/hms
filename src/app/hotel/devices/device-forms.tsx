"use client";

import { useActionState, useState } from "react";
import { removeDeviceAction } from "@/app/actions";
import { FormError, SubmitButton } from "@/components/form";

export function RemoveDeviceForm({ deviceId, name }: { deviceId: string; name: string }) {
  const [state, action] = useActionState(removeDeviceAction, {});
  const [asking, setAsking] = useState(false);
  if (!asking) {
    return (
      <button className="secondary" onClick={() => setAsking(true)} aria-label={`Remove ${name}`}>
        Remove
      </button>
    );
  }
  return (
    <form action={action}>
      <FormError message={state.error} />
      <input type="hidden" name="deviceId" value={deviceId} />
      <p>{name} will stop syncing, and clear its data the next time it connects.</p>
      <SubmitButton className="danger">Remove device</SubmitButton>{" "}
      <button type="button" className="secondary" onClick={() => setAsking(false)}>
        Keep
      </button>
    </form>
  );
}
