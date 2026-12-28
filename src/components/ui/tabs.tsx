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
        "[&_[aria-current=page]]:border-primary [&_[aria-current=page]]:bg-primary [&_[aria-current=page]]:text-primary-foreground",
        "[&_[aria-pressed=true]]:border-primary [&_[aria-pressed=true]]:bg-primary [&_[aria-pressed=true]]:text-primary-foreground",
        "[&_[aria-current=true]]:border-primary [&_[aria-current=true]]:bg-primary [&_[aria-current=true]]:text-primary-foreground",
        className,
      )}
    />
  );
}
