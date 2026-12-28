import type { ComponentProps } from "react";
import { cx } from "./cx";

/** The look of a text box or a drop-down list, for the ones that are not plain elements in a page. */
export const inputClass =
  "block min-h-11 w-full rounded-lg border border-edge bg-surface px-3 py-2 text-base text-ink shadow-none placeholder:text-muted focus:border-accent-600 focus:outline-3 focus:outline-accent-100 disabled:bg-wash";

/**
 * A caption with its box. Either `<Labeled><span>Name</span><input /></Labeled>`, or a `div` (`as="div"`) around
 * `<label><span>Name</span><input /></label>`. The `span` is the caption and a `small` is a hint. Text boxes and lists
 * get their look from the plain elements (globals.css).
 */
export function Labeled({ as = "label", className, ...props }: (ComponentProps<"label"> | ComponentProps<"div">) & { as?: "label" | "div" }) {
  const Tag = as as "label";
  return (
    <Tag
      {...(props as ComponentProps<"label">)}
      className={cx(
        "mb-4 block min-w-0 [&>span]:mb-1 [&>span]:block [&>span]:text-sm [&>span]:font-semibold [&>small]:mt-1 [&>small]:block [&>small]:text-muted",
        "[&>label]:block [&>label>span]:mb-1 [&>label>span]:block [&>label>span]:text-sm [&>label>span]:font-semibold",
        className,
      )}
    />
  );
}

export function Input({ className, ...props }: ComponentProps<"input">) {
  return <input {...props} className={cx(inputClass, className)} />;
}

export function Select({ className, ...props }: ComponentProps<"select">) {
  return <select {...props} className={cx(inputClass, className)} />;
}
