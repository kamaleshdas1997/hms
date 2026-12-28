"use client";

import Link from "next/link";
import { useActionState, useState } from "react";
import { logInAction, mfaLoginAction } from "@/app/actions";
import { Field, FormError, SubmitButton } from "@/components/form";
import { Button, Card } from "@/components/ui";

export function LoginForm() {
  const [state, action] = useActionState(logInAction, {});
  const [email, setEmail] = useState("");
  if (state.done === "code_needed") return <CodeStep />;
  return (
    <Card as="form" action={action}>
      <FormError message={state.error} />
      <Field
        label="Email"
        name="email"
        type="email"
        autoComplete="username"
        value={email}
        onChange={(e) => setEmail(e.target.value)}
      />
      <Field label="Password" name="password" type="password" autoComplete="current-password" />
      <SubmitButton className="w-full">Log in</SubmitButton>
      <p>
        <Link href="/forgot-password">Forgot your password?</Link>
      </p>
    </Card>
  );
}

/** The second step, for people who switched on two-step login. The password alone has not logged them in. */
function CodeStep() {
  const [state, action] = useActionState(mfaLoginAction, {});
  const [recovery, setRecovery] = useState(false);
  return (
    <Card as="form" action={action} aria-label="Two-step login">
      <h2>Enter your code</h2>
      <FormError message={state.error} />
      <input type="hidden" name="kind" value={recovery ? "recovery" : "app"} />
      {recovery ? (
        <Field label="Recovery code" name="code" autoComplete="off" hint="Each recovery code works once. Using one switches two-step login off, so set it up again afterwards." />
      ) : (
        <Field label="6-digit code from your authenticator app" name="code" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6} />
      )}
      <SubmitButton className="w-full">Log in</SubmitButton>
      <p>
        <Button variant="secondary" type="button" onClick={() => setRecovery(!recovery)}>
          {recovery ? "Use the app's code instead" : "Use a recovery code"}
        </Button>
      </p>
    </Card>
  );
}
