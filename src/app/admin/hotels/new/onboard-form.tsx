"use client";

import Link from "next/link";
import { useActionState, useState } from "react";
import { onboardHotelAction } from "@/app/actions";
import { Field, FormError, SubmitButton, TemporaryPassword } from "@/components/form";
import type { OnboardingChoices } from "@/server/hotels";
import { formatPlanPrice } from "@/shared/format";

export function OnboardForm({ plans, owners }: OnboardingChoices) {
  const [state, action] = useActionState(onboardHotelAction, {});
  // Kept in state, because React clears a form's own values after each submit.
  const [values, setValues] = useState({
    hotelName: "",
    planCode: plans[0]?.code ?? "",
    ownerKind: "new",
    ownerName: "",
    ownerEmail: "",
    ownerId: "",
  });
  const bind = (name: keyof typeof values) => ({
    name,
    value: values[name],
    onChange: (e: { target: { value: string } }) =>
      setValues((v) => ({ ...v, [name]: e.target.value })),
  });

  if (state.done) {
    const { hotelName, ownerEmail, temporaryPassword } = state.done;
    return (
      <section className="card" role="status">
        <h2>{hotelName} is ready</h2>
        {temporaryPassword ? (
          <TemporaryPassword email={ownerEmail} password={temporaryPassword} />
        ) : (
          <p>{ownerEmail} can open it with their usual login.</p>
        )}
        <Link href="/admin/hotels" className="button">Go to hotels</Link>
      </section>
    );
  }

  return (
    <form action={action} className="card">
      <FormError message={state.error} />
      <Field label="Hotel name" {...bind("hotelName")} />
      <label className="field">
        <span>Subscription plan</span>
        <select {...bind("planCode")}>
          {plans.map((p) => (
            <option key={p.code} value={p.code}>
              {p.name}: {formatPlanPrice(p.pricePaise)}
              {p.trialDays ? ` for ${p.trialDays} days` : ""}
            </option>
          ))}
        </select>
      </label>
      {owners.length > 0 && (
        <label className="field">
          <span>Owner</span>
          <select {...bind("ownerKind")}>
            <option value="new">New owner</option>
            <option value="existing">Someone who already owns a hotel here</option>
          </select>
        </label>
      )}
      {values.ownerKind === "existing" ? (
        <label className="field">
          <span>Existing owner</span>
          <select required {...bind("ownerId")}>
            <option value="">Choose an owner</option>
            {owners.map((o) => (
              <option key={o.id} value={o.id}>
                {o.name} ({o.email})
              </option>
            ))}
          </select>
        </label>
      ) : (
        <>
          <Field label="Owner name" {...bind("ownerName")} />
          <Field label="Owner email" type="email" {...bind("ownerEmail")} />
        </>
      )}
      <SubmitButton>Create hotel</SubmitButton>
    </form>
  );
}
