"use client";

import { useActionState, useState } from "react";
import { removeDeviceAction } from "@/app/actions";
import { FormError, SubmitButton } from "@/components/form";
import { Button } from "@/components/ui";

export function RemoveDeviceForm({ deviceId, name }: { deviceId: string; name: string }) {
  const [state, action] = useActionState(removeDeviceAction, {});
  const [asking, setAsking] = useState(false);
  if (!asking) {
    return (
      <Button variant="secondary" onClick={() => setAsking(true)} aria-label={`Remove ${name}`}>
        Remove
      </Button>
    );
  }
  return (
    <form action={action}>
      <FormError message={state.error} />
      <input type="hidden" name="deviceId" value={deviceId} />
      <p>{name} will stop syncing, and clear its data the next time it connects.</p>
      <SubmitButton variant="danger">Remove device</SubmitButton>{" "}
      <Button variant="secondary" type="button" onClick={() => setAsking(false)}>
        Keep
      </Button>
    </form>
  );
}
