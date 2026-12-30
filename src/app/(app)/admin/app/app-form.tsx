"use client";

import { useActionState } from "react";
import { saveAppSettingsAction } from "@/app/actions";
import { useSavedToast } from "@/components/use-saved-toast";
import { Field, FormError, SubmitButton } from "@/components/form";
import { Card } from "@/components/ui";
import { MAX_LOGO_BYTES, type AppSettings } from "@/shared/app-settings";

export function AppForm({ settings }: { settings: AppSettings }) {
  const [state, action] = useActionState(saveAppSettingsAction, {});
  useSavedToast(state.done);
  return (
    <Card as="section" aria-label="App details">
      <form action={action}>
        <FormError message={state.error} />
        <Field label="App name" name="name" defaultValue={settings.name} maxLength={80} hint="Shown at the top of the menu." />
        <Field label="Mail" name="email" type="email" required={false} defaultValue={settings.email ?? ""} />
        <Field label="GST number" name="gstin" required={false} defaultValue={settings.gstin ?? ""} maxLength={15} />
        <Field label="Phone number" name="phone" type="tel" required={false} defaultValue={settings.phone ?? ""} />
        <Field label="Address" name="address" required={false} defaultValue={settings.address ?? ""} maxLength={300} />
        <div className="mb-4">
          <span className="mb-1 block text-sm font-semibold">Logo (optional)</span>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          {settings.logo && <img src={settings.logo} alt="The current logo" className="mb-2 size-14 rounded-lg border border-line object-contain" />}
          <input type="file" name="logo" accept="image/png,image/jpeg,image/webp" aria-label="Logo" className="block text-sm" />
          <p className="m-0 mt-1 text-xs text-muted-foreground">PNG, JPEG or WebP, under {Math.round(MAX_LOGO_BYTES / 1000)} KB. A square picture looks best.</p>
          {settings.logo && (
            <label className="mt-2 flex items-center gap-2 text-sm">
              <input type="checkbox" name="removeLogo" /> Remove the logo
            </label>
          )}
        </div>
        <SubmitButton>Save app details</SubmitButton>
      </form>
    </Card>
  );
}
