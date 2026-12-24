"use client";

import { useId, type InputHTMLAttributes, type ReactNode } from "react";
import { useFormStatus } from "react-dom";

export function Field({
  label,
  hint,
  ...input
}: { label: string; hint?: string } & InputHTMLAttributes<HTMLInputElement>) {
  const hintId = useId();
  return (
    <div className="field">
      <label>
        <span>{label}</span>
        <input required aria-describedby={hint && hintId} {...input} />
      </label>
      {hint && <small id={hintId}>{hint}</small>}
    </div>
  );
}

export function SubmitButton({ children, className }: { children: ReactNode; className?: string }) {
  const { pending } = useFormStatus();
  return (
    <button className={className} disabled={pending}>
      {pending ? "Please wait…" : children}
    </button>
  );
}

export function FormError({ message }: { message?: string }) {
  return message ? (
    <p className="notice error" role="alert">
      {message}
    </p>
  ) : null;
}

export function TemporaryPassword({ email, password }: { email: string; password: string }) {
  return (
    <dl className="credentials">
      <dt>Email</dt>
      <dd>{email}</dd>
      <dt>Temporary password</dt>
      <dd>
        <code data-testid="temporary-password">{password}</code>
      </dd>
      <dd>
        Copy it now. It is shown only once, and it must be changed at the first login.
      </dd>
    </dl>
  );
}
