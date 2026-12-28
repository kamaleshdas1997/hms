"use client";

import { useActionState, useState } from "react";
import { confirmMfaAction, disableMfaAction, startMfaAction } from "@/app/actions";
import { Field, FormError, SubmitButton } from "@/components/form";
import { Button, Card } from "@/components/ui";

type Setup = { factorId: string; qrCode: string; secret: string };

export function SecurityForms({ enabled, recoveryLeft }: { enabled: boolean; recoveryLeft: number }) {
  const [setup, setSetup] = useState<Setup | null>(null);
  const [startError, setStartError] = useState("");
  const [confirmed, confirm] = useActionState(confirmMfaAction, {});
  const [off, turnOff] = useActionState(disableMfaAction, {});

  if (confirmed.done) {
    return (
      <Card as="section" role="status" aria-label="Recovery codes">
        <h2>Two-step login is on</h2>
        <p>Keep these recovery codes somewhere safe. <strong>They are shown only now.</strong> Each works once, if you lose your phone.</p>
        <ul aria-label="Recovery codes list">{confirmed.done.map((c) => <li key={c}><code>{c}</code></li>)}</ul>
      </Card>
    );
  }
  if (enabled) {
    return (
      <>
        <p role="status">Two-step login is <strong>on</strong>. {recoveryLeft} recovery {recoveryLeft === 1 ? "code is" : "codes are"} left.</p>
        <h2>Switch it off</h2>
        <Card as="form" action={turnOff} aria-label="Switch off two-step login">
          <FormError message={off.error} />
          <Field label="Your password" name="password" type="password" autoComplete="current-password" />
          <Field label="Current 6-digit code" name="code" inputMode="numeric" pattern="[0-9]{6}" maxLength={6} autoComplete="one-time-code" />
          <SubmitButton variant="danger">Switch off two-step login</SubmitButton>
        </Card>
      </>
    );
  }
  if (!setup) {
    return (
      <>
        <FormError message={startError} />
        <Button
          type="button"
          onClick={async () => {
            const r = await startMfaAction();
            if (r.done) setSetup(r.done);
            else setStartError(r.error ?? "Could not start.");
          }}
        >
          Switch on two-step login
        </Button>
      </>
    );
  }
  return (
    <Card as="form" action={confirm} aria-label="Confirm two-step login">
      <h2>Scan, then confirm</h2>
      <p>Scan this picture with an authenticator app (Google Authenticator, Microsoft Authenticator, Authy), then type the 6-digit code it shows.</p>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={setup.qrCode} alt="QR code for your authenticator app" width={200} height={200} />
      <p>Cannot scan? Type this key into the app: <code>{setup.secret}</code></p>
      <FormError message={confirmed.error} />
      <input type="hidden" name="factorId" value={setup.factorId} />
      <Field label="6-digit code" name="code" inputMode="numeric" pattern="[0-9]{6}" maxLength={6} autoComplete="one-time-code" />
      <SubmitButton>Confirm and switch on</SubmitButton>
    </Card>
  );
}
