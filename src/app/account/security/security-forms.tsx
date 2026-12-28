"use client";

import { useActionState, useState } from "react";
import { confirmMfaAction, disableMfaAction, startMfaAction } from "@/app/actions";
import { Field, FormError, SubmitButton } from "@/components/form";
import { toast } from "sonner";
import { Button, Card } from "@/components/ui";

/** Where the person is in switching two-step login on: scan, confirm, then keep the recovery codes. */
function Step({ now }: { now: 1 | 2 | 3 }) {
  const names = ["Scan", "Confirm", "Save codes"];
  return (
    <ol aria-label="Steps" className="mb-4 flex list-none gap-2 p-0 text-sm">
      {names.map((n, i) => (
        <li key={n} aria-current={now === i + 1 ? "step" : undefined} className={now === i + 1 ? "rounded-full bg-primary px-3 py-1 font-semibold text-primary-foreground" : "rounded-full border border-line px-3 py-1 text-muted-foreground"}>
          {i + 1}. {n}
        </li>
      ))}
    </ol>
  );
}

type Setup = { factorId: string; qrCode: string; secret: string };

export function SecurityForms({ enabled, recoveryLeft }: { enabled: boolean; recoveryLeft: number }) {
  const [setup, setSetup] = useState<Setup | null>(null);
  const [startError, setStartError] = useState("");
  const [confirmed, confirm] = useActionState(confirmMfaAction, {});
  const [off, turnOff] = useActionState(disableMfaAction, {});

  if (confirmed.done) {
    return (
      <Card as="section" role="status" aria-label="Recovery codes">
        <Step now={3} />
        <h2>Two-step login is on</h2>
        <p>Keep these recovery codes somewhere safe. <strong>They are shown only now.</strong> Each works once, if you lose your phone.</p>
        <ul aria-label="Recovery codes list">{confirmed.done.map((c) => <li key={c}><code>{c}</code></li>)}</ul>
        <div className="flex flex-wrap gap-2">
          <Button
            type="button" variant="secondary"
            onClick={() => void navigator.clipboard.writeText(confirmed.done!.join("\n")).then(() => toast.success("Copied."), () => toast.error("Could not copy. Select the codes and copy by hand."))}
          >
            Copy the codes
          </Button>
          <Button
            type="button" variant="secondary"
            onClick={() => {
              const url = URL.createObjectURL(new Blob([["Hotel management recovery codes. Each works once.", "", ...confirmed.done!, ""].join("\n")], { type: "text/plain" }));
              const a = document.createElement("a");
              a.href = url; a.download = "recovery-codes.txt"; a.click();
              URL.revokeObjectURL(url);
            }}
          >
            Download the codes
          </Button>
        </div>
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
      <Step now={1} />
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
