import Link from "next/link";
import type { ButtonHTMLAttributes, ComponentProps } from "react";
import { buttonVariants } from "@/components/shadcn/button";
import { cn } from "@/lib/utils";

export type ButtonVariant = "primary" | "secondary" | "ghost" | "danger";

// The names the screens use, on shadcn's variants.
const variants = { primary: "default", secondary: "outline", ghost: "ghost", danger: "destructive" } as const;

/** Tall enough to touch on a phone. */
const touch = "min-h-11 px-4 md:min-h-9 md:h-auto disabled:cursor-wait";

/** A button that is switched on (a chosen period, the open view) stays filled, also while the pointer is over it. */
const chosen =
  "aria-[pressed=true]:border-primary aria-[pressed=true]:bg-primary aria-[pressed=true]:text-primary-foreground aria-[pressed=true]:hover:bg-primary/90 " +
  "aria-[current=page]:border-primary aria-[current=page]:bg-primary aria-[current=page]:text-primary-foreground aria-[current=page]:hover:bg-primary/90";

/** The class names of a button, for a link that has to look like one. */
export function buttonClass(variant: ButtonVariant = "primary", className?: string): string {
  return cn(buttonVariants({ variant: variants[variant] }), touch, chosen, "no-underline", className);
}

export function Button({ variant = "primary", className, ...props }: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: ButtonVariant }) {
  return <button data-slot="button" {...props} className={buttonClass(variant, className)} />;
}

export function LinkButton({ variant = "primary", className, ...props }: ComponentProps<typeof Link> & { variant?: ButtonVariant }) {
  return <Link data-slot="button" {...props} className={buttonClass(variant, className)} />;
}
