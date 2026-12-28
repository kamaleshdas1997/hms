import Link from "next/link";
import type { ButtonHTMLAttributes, ComponentProps } from "react";
import { cx } from "./cx";

export type ButtonVariant = "primary" | "secondary" | "ghost" | "danger";

const base =
  "inline-flex min-h-11 cursor-pointer items-center justify-center gap-2 rounded-lg border px-4 py-2 text-center text-sm font-semibold leading-5 no-underline shadow-none transition-colors " +
  "focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-accent-900 disabled:cursor-wait disabled:opacity-60";

const variants: Record<ButtonVariant, string> = {
  primary: "border-accent-600 bg-accent-600 text-white hover:border-accent-700 hover:bg-accent-700",
  secondary: "border-edge bg-surface text-accent-700 hover:bg-accent-50",
  ghost: "border-transparent bg-transparent text-accent-700 hover:bg-accent-50",
  danger: "border-danger-600 bg-danger-600 text-white hover:border-danger-700 hover:bg-danger-700",
};

/** The class names of a button, for a link that has to look like one. */
export function buttonClass(variant: ButtonVariant = "primary", className?: string): string {
  return cx(base, variants[variant], className);
}

export function Button({ variant = "primary", className, ...props }: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: ButtonVariant }) {
  return <button {...props} className={buttonClass(variant, className)} />;
}

export function LinkButton({ variant = "primary", className, ...props }: ComponentProps<typeof Link> & { variant?: ButtonVariant }) {
  return <Link {...props} className={buttonClass(variant, className)} />;
}
