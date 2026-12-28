import type { ComponentProps } from "react";
import { cx } from "./cx";

/**
 * A row of buttons that switch the view. The chosen one (aria-current or aria-pressed) is filled, so it is not marked by
 * colour alone: it is the only filled one.
 */
export function Tabs({ className, ...props }: ComponentProps<"nav">) {
  return (
    <nav
      {...props}
      className={cx(
        "mb-5 flex flex-wrap gap-2",
        "[&_[aria-current=page]]:border-accent-600 [&_[aria-current=page]]:bg-accent-600 [&_[aria-current=page]]:text-white",
        "[&_[aria-pressed=true]]:border-accent-600 [&_[aria-pressed=true]]:bg-accent-600 [&_[aria-pressed=true]]:text-white",
        "[&_[aria-current=true]]:border-accent-600 [&_[aria-current=true]]:bg-accent-600 [&_[aria-current=true]]:text-white",
        className,
      )}
    />
  );
}
