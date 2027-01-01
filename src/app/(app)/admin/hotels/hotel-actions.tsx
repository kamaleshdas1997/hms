"use client";

import { useActionState } from "react";
import { provisionHotelAction, reactivateHotelAction, startSupportAction, suspendHotelAction } from "@/app/actions";
import { Field, FormError, SubmitButton } from "@/components/form";

export function HotelActions({ id, name, suspended, provisioning = false }: { id: string; name: string; suspended: boolean; provisioning?: boolean }) {
  const [statusState, statusAction] = useActionState(
    suspended ? reactivateHotelAction : suspendHotelAction,
    {},
  );
  const [supportState, supportAction] = useActionState(startSupportAction, {});
  const [setupState, setupAction] = useActionState(provisionHotelAction, {});
  if (provisioning) {
    return (
      <form action={setupAction} aria-label="Finish setting up" className="flex flex-col gap-3">
        <FormError message={setupState.error} />
        <input type="hidden" name="hotelId" value={id} />
        <p>{name} is saved, but its schema was not made yet, so nobody can use it. Try again: it is safe to repeat.</p>
        <SubmitButton>Finish setting up</SubmitButton>
      </form>
    );
  }
  return (
    <div aria-label={`Manage ${name}`} className="flex flex-col gap-6">
      <form action={statusAction} aria-label={suspended ? "Reactivate" : "Suspend"}>
        <FormError message={statusState.error} />
        <input type="hidden" name="hotelId" value={id} />
        <p>
          {suspended
            ? "Its owner and managers cannot use the app until you reactivate it."
            : "Its owner and managers will see a message and cannot use the app until you reactivate it."}
        </p>
        <Field label="Reason (kept in the log)" name="reason" required={false} maxLength={500} />
        <SubmitButton variant={suspended ? undefined : "danger"}>
          {suspended ? "Reactivate hotel" : "Suspend hotel"}
        </SubmitButton>
      </form>
      <form action={supportAction} aria-label="Support access">
        <FormError message={supportState.error} />
        <input type="hidden" name="hotelId" value={id} />
        <p>Open the hotel to help its staff. You act as its owner and every change is logged.</p>
        <Field label="Why do you need access?" name="reason" minLength={10} maxLength={500} />
        <SubmitButton variant="secondary">Open for support</SubmitButton>
      </form>
    </div>
  );
}
