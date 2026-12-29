"use client";

import { useActionState, useState } from "react";
import { saveProfileAction } from "@/app/actions";
import { useSavedToast } from "@/components/use-saved-toast";
import { Field, FormError, SubmitButton } from "@/components/form";
import type { StoredProfile } from "@/server/hotel-profile";
import { STATES } from "@/shared/hotel-profile";
import { Card, Labeled, Switch } from "@/components/ui";

export function ProfileForm({ profile }: { profile: StoredProfile }) {
  const [state, action] = useActionState(saveProfileAction, {});
  useSavedToast(state.done);
  const [registered, setRegistered] = useState(profile.gstRegistered);
  return (
    <Card as="form" action={action} aria-label="Hotel details">
      <FormError message={state.error} />
      <h2>Hotel</h2>
      <Field label="Hotel name" name="name" defaultValue={profile.name} maxLength={120} />
      <Field label="Address" name="address" defaultValue={profile.address ?? ""} required={false} maxLength={300} />
      <Labeled as="div">
        <label>
          <span>State</span>
          <select name="state" defaultValue={profile.state ?? ""}>
            <option value="">Not set</option>
            {STATES.map((s) => (
              <option key={s} value={s}>{s}</option>
            ))}
          </select>
        </label>
      </Labeled>
      <h2>GST</h2>
      <Switch>
        <span>The hotel is registered for GST</span>
        <input type="checkbox" role="switch" name="gstRegistered" checked={registered} onChange={(e) => setRegistered(e.target.checked)} />
      </Switch>
      <Field
        label="GSTIN" name="gstin" defaultValue={profile.gstin ?? ""} required={registered} maxLength={15}
        hint={registered ? "Required: 15 letters and numbers, like 29ABCDE1234F1Z5." : "Not needed while the hotel is not GST registered. Bills will have no GST."}
      />
      <h2>Contact</h2>
      <Field label="Website" name="website" type="url" defaultValue={profile.website ?? ""} required={false} />
      <Field label="Hotel email" name="contactEmail" type="email" defaultValue={profile.contactEmail ?? ""} required={false} />
      <h2>Times and currency</h2>
      <Field label="Currency" name="currency" defaultValue={profile.currency} maxLength={3} />
      <Field label="Time zone" name="timeZone" defaultValue={profile.timeZone} hint="Like Asia/Kolkata." />
      <Field label="Check-in time" name="checkInTime" type="time" defaultValue={profile.checkInTime} />
      <Field label="Checkout time" name="checkOutTime" type="time" defaultValue={profile.checkOutTime} />
      <div className="sticky bottom-0 -mx-5 -mb-5 mt-6 flex justify-end rounded-b-xl border-t border-line bg-card/95 px-5 py-3 backdrop-blur max-md:bottom-[calc(4.25rem+env(safe-area-inset-bottom))]">
        <SubmitButton>Save details</SubmitButton>
      </div>
    </Card>
  );
}
