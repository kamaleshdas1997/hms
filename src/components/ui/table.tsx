import type { ComponentProps } from "react";
import { cx } from "./cx";

/** The frame of a table of figures: `<TableScroll><table>…</table></TableScroll>`. A wide table scrolls inside it on a phone. */
export function TableScroll({ className, ...props }: ComponentProps<"div">) {
  return (
    <div
      {...props}
      className={cx(
        "mb-5 overflow-x-auto rounded-xl border border-line bg-surface shadow-card",
        "[&_table]:m-0 [&_table]:w-full [&_table]:border-collapse [&_table]:text-sm [&_caption]:px-4 [&_caption]:py-3 [&_caption]:text-left [&_caption]:font-semibold",
        "[&_th]:border-b [&_th]:border-line [&_th]:bg-wash [&_th]:px-4 [&_th]:py-2.5 [&_th]:text-left [&_th]:text-xs [&_th]:font-semibold [&_th]:uppercase [&_th]:tracking-wide [&_th]:text-muted-foreground",
        "[&_td]:border-b [&_td]:border-line [&_td]:px-4 [&_td]:py-3 [&_td]:align-top [&_tr:last-child_td]:border-b-0",
        className,
      )}
    />
  );
}
