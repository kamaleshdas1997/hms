"use client";

import { useActionState } from "react";
import { reactivateHotelAction, startSupportAction, suspendHotelAction } from "@/app/actions";
import { Field, FormError, SubmitButton } from "@/components/form";

export function HotelActions({ id, name, suspended }: { id: string; name: string; suspended: boolean }) {
  const [statusState, statusAction] = useActionState(
    suspended ? reactivateHotelAction : suspendHotelAction,
    {},
  );
  const [supportState, supportAction] = useActionState(startSupportAction, {});
  return (
    <details className="manage">
      <summary>Manage {name}</summary>
      <form action={statusAction} aria-label={suspended ? "Reactivate" : "Suspend"}>
        <FormError message={statusState.error} />
        <input type="hidden" name="hotelId" value={id} />
        <p>
          {suspended
            ? "Its owner and managers cannot use the app until you reactivate it."
            : "Its owner and managers will see a message and cannot use the app until you reactivate it."}
        </p>
        <Field label="Reason (kept in the log)" name="reason" required={false} maxLength={500} />
        <SubmitButton className={suspended ? undefined : "danger"}>
          {suspended ? "Reactivate hotel" : "Suspend hotel"}
        </SubmitButton>
      </form>
      <form action={supportAction} aria-label="Support access">
        <FormError message={supportState.error} />
        <input type="hidden" name="hotelId" value={id} />
        <p>Open the hotel to help its staff. You act as its owner and every change is logged.</p>
        <Field label="Why do you need access?" name="reason" minLength={10} maxLength={500} />
        <SubmitButton className="secondary">Open for support</SubmitButton>
      </form>
    </details>
  );
}
