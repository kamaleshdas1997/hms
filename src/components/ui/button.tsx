import Link from "next/link";
import type { ButtonHTMLAttributes, ComponentProps } from "react";
import { buttonVariants } from "@/components/shadcn/button";
import { cn } from "@/lib/utils";

export type ButtonVariant = "primary" | "secondary" | "ghost" | "danger";

// The names the screens use, on shadcn's variants.
const variants = { primary: "default", secondary: "outline", ghost: "ghost", danger: "destructive" } as const;

/** Tall enough to touch on a phone. */
const touch = "min-h-11 px-4 md:min-h-9 md:h-auto disabled:cursor-wait";

/** The class names of a button, for a link that has to look like one. */
export function buttonClass(variant: ButtonVariant = "primary", className?: string): string {
  return cn(buttonVariants({ variant: variants[variant] }), touch, "no-underline", className);
}

export function Button({ variant = "primary", className, ...props }: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: ButtonVariant }) {
  return <button data-slot="button" {...props} className={buttonClass(variant, className)} />;
}

export function LinkButton({ variant = "primary", className, ...props }: ComponentProps<typeof Link> & { variant?: ButtonVariant }) {
  return <Link data-slot="button" {...props} className={buttonClass(variant, className)} />;
}
