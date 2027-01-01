"use client";

import Link from "next/link";
import { useActionState, useState } from "react";
import { onboardHotelAction } from "@/app/actions";
import { Field, FormError, SubmitButton, TemporaryPassword } from "@/components/form";
import type { OnboardingChoices } from "@/server/hotels";
import { formatPlanPrice } from "@/shared/format";
import { schemaNameProblem } from "@/shared/schema-name";
import { Card, Labeled, buttonClass } from "@/components/ui";

export function OnboardForm({ plans, owners }: OnboardingChoices) {
  const [state, action] = useActionState(onboardHotelAction, {});
  // Kept in state, because React clears a form's own values after each submit.
  const [values, setValues] = useState({
    hotelName: "",
    schemaName: "",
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
    const { hotelName, ownerEmail, temporaryPassword, schemaName, ready, problem } = state.done;
    return (
      <Card as="section" role="status">
        <h2>{ready ? `${hotelName} is ready` : `${hotelName} is saved, but not open yet`}</h2>
        <p>Its data is kept in the schema <code>{schemaName}</code>.</p>
        {!ready && <p>{problem ?? "Its schema could not be made."} The owner&apos;s login is made. Open the hotel in the list and choose Finish setting up.</p>}
        {temporaryPassword ? (
          <TemporaryPassword email={ownerEmail} password={temporaryPassword} />
        ) : (
          <p>{ownerEmail} can open it with their usual login.</p>
        )}
        <Link href="/admin/hotels" className={buttonClass()}>Go to hotels</Link>
      </Card>
    );
  }

  return (
    <Card as="form" action={action}>
      <FormError message={state.error} />
      <h2>Hotel</h2>
      <Field label="Hotel name" {...bind("hotelName")} />
      <Field
        label="Schema name"
        {...bind("schemaName")}
        error={values.schemaName ? (schemaNameProblem(values.schemaName) ?? undefined) : undefined}
        autoComplete="off" spellCheck={false} maxLength={40} pattern="[a-z][a-z0-9_]{2,39}"
        hint="Where this hotel keeps its rooms, bookings, guests and money in the database. Lowercase letters, digits and underscores, starting with a letter, 3 to 40 characters, for example grand_palace. It cannot be changed later."
      />
      <Labeled>
        <span>Subscription plan</span>
        <select {...bind("planCode")}>
          {plans.map((p) => (
            <option key={p.code} value={p.code}>
              {p.name}: {formatPlanPrice(p.pricePaise)}
              {p.trialDays ? ` for ${p.trialDays} days` : ""}
            </option>
          ))}
        </select>
      </Labeled>
      <h2>Owner</h2>
      {owners.length > 0 && (
        <Labeled>
          <span>Owner</span>
          <select {...bind("ownerKind")}>
            <option value="new">New owner</option>
            <option value="existing">Someone who already owns a hotel here</option>
          </select>
        </Labeled>
      )}
      {values.ownerKind === "existing" ? (
        <Labeled>
          <span>Existing owner</span>
          <select required {...bind("ownerId")}>
            <option value="">Choose an owner</option>
            {owners.map((o) => (
              <option key={o.id} value={o.id}>
                {o.name} ({o.email})
              </option>
            ))}
          </select>
        </Labeled>
      ) : (
        <>
          <Field label="Owner name" {...bind("ownerName")} />
          <Field label="Owner email" type="email" {...bind("ownerEmail")} />
        </>
      )}
      <SubmitButton>Create hotel</SubmitButton>
    </Card>
  );
}
