"use client";

import Link from "next/link";
import { useActionState, useState } from "react";
import { logInAction } from "@/app/actions";
import { Field, FormError, SubmitButton } from "@/components/form";

export function LoginForm() {
  const [state, action] = useActionState(logInAction, {});
  const [email, setEmail] = useState("");
  return (
    <form action={action} className="card">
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
      <SubmitButton>Log in</SubmitButton>
      <p>
        <Link href="/forgot-password">Forgot your password?</Link>
      </p>
    </form>
  );
}
