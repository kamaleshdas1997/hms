"use client";

import { useEffect, useId, useRef, type InputHTMLAttributes, type ReactNode } from "react";
import { toast } from "sonner";
import { useFormStatus } from "react-dom";
import { Button, Notice, inputClass, type ButtonVariant } from "./ui";

/**
 * A labelled text field. `error` is a problem found as the person types: it is shown under the field, and the browser refuses to send
 * the form while it is set (the server checks again).
 */
export function Field({
  label,
  hint,
  error,
  ...input
}: { label: string; hint?: string; error?: string } & InputHTMLAttributes<HTMLInputElement>) {
  const hintId = useId();
  const errorId = useId();
  const box = useRef<HTMLInputElement>(null);
  useEffect(() => box.current?.setCustomValidity(error ?? ""), [error]);
  return (
    <div className="mb-4">
      <label className="block">
        <span className="mb-1 block text-sm font-semibold">{label}</span>
        <input
          ref={box}
          required
          aria-invalid={error ? true : undefined}
          aria-describedby={[hint && hintId, error && errorId].filter(Boolean).join(" ") || undefined}
          className={inputClass}
          {...input}
        />
      </label>
      {error && (
        <small id={errorId} role="alert" className="mt-1 block font-semibold text-danger-700">
          {error}
        </small>
      )}
      {hint && (
        <small id={hintId} className="mt-1 block text-muted-foreground">
          {hint}
        </small>
      )}
    </div>
  );
}

export function SubmitButton({
  children,
  variant,
  className,
}: {
  children: ReactNode;
  variant?: ButtonVariant;
  className?: string;
}) {
  const { pending } = useFormStatus();
  return (
    <Button variant={variant} className={className} disabled={pending}>
      {pending ? "Please wait…" : children}
    </Button>
  );
}

export function FormError({ message }: { message?: string }) {
  return message ? (
    <Notice tone="error" role="alert">
      {message}
    </Notice>
  ) : null;
}

export function TemporaryPassword({ email, password }: { email: string; password: string }) {
  return (
    <dl className="mb-4 rounded-lg border border-line bg-wash p-4 [&_dd]:m-0 [&_dd]:mb-3 [&_dt]:text-sm [&_dt]:text-muted-foreground">
      <dt>Email</dt>
      <dd>{email}</dd>
      <dt>Temporary password</dt>
      <dd>
        <code data-testid="temporary-password" className="text-xl font-semibold tracking-wide">
          {password}
        </code>
      </dd>
      <dd>
        Copy it now. It is shown only once, and it must be changed at the first login.
      </dd>
      <dd>
        <Button
          type="button" variant="secondary"
          onClick={() => void navigator.clipboard.writeText(password).then(() => toast.success("Copied."), () => toast.error("Could not copy. Select it and copy by hand."))}
        >
          Copy the password
        </Button>
      </dd>
    </dl>
  );
}
