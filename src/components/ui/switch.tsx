import type { ComponentProps } from "react";
import { cx } from "./cx";

/** An on/off row: `<Switch><span>Caption</span><input type="checkbox" /></Switch>`. The box becomes a switch. */
export function Switch({ className, ...props }: ComponentProps<"label">) {
  return (
    <label
      {...props}
      className={cx(
        "mb-2 flex min-h-11 cursor-pointer items-center justify-between gap-4",
        "[&_input]:relative [&_input]:m-0 [&_input]:h-6 [&_input]:w-11 [&_input]:flex-none [&_input]:cursor-pointer [&_input]:appearance-none [&_input]:rounded-full [&_input]:bg-edge [&_input]:transition-colors",
        "[&_input]:after:absolute [&_input]:after:left-0.5 [&_input]:after:top-0.5 [&_input]:after:h-5 [&_input]:after:w-5 [&_input]:after:rounded-full [&_input]:after:bg-white [&_input]:after:shadow-card [&_input]:after:transition-transform [&_input]:after:content-['']",
        "[&_input:checked]:bg-accent-600 [&_input:checked]:after:translate-x-5",
        "[&_input:focus-visible]:outline-3 [&_input:focus-visible]:outline-offset-2 [&_input:focus-visible]:outline-accent-900",
        "forced-colors:[&_input]:appearance-auto",
        className,
      )}
    />
  );
}
