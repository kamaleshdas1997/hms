import type { ComponentProps } from "react";
import { cx } from "./cx";

export type ChipTone = "neutral" | "good" | "warning" | "danger";

const tones: Record<ChipTone, string> = {
  neutral: "bg-wash text-muted",
  good: "bg-accent-100 text-accent-900",
  warning: "border border-warn-300 bg-warn-50 text-warn-800",
  danger: "bg-danger-50 text-danger-700",
};

/** A short status. It is always a word, never a colour alone. */
export function Chip({ tone = "good", className, ...props }: ComponentProps<"span"> & { tone?: ChipTone }) {
  return <span {...props} className={cx("inline-block whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-semibold leading-5", tones[tone], className)} />;
}
