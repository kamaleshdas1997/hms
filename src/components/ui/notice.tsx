import type { ComponentProps } from "react";
import { cx } from "./cx";

export type Tone = "info" | "warning" | "error";

const tones: Record<Tone, string> = {
  info: "border-accent-100 bg-accent-50 text-accent-900",
  warning: "border-warn-300 bg-warn-50 text-warn-800",
  error: "border-danger-200 bg-danger-50 text-danger-700",
};

/** A message that sits in the page. The colour is never the only sign: the words say what it is. */
export function Notice({ tone = "info", className, ...props }: ComponentProps<"div"> & { tone?: Tone }) {
  return <div {...props} className={cx("mb-4 rounded-lg border px-4 py-3 text-sm leading-6", tones[tone], className)} />;
}
