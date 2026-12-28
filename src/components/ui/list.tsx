import type { ComponentProps } from "react";
import { cx } from "./cx";

/** Rows in a panel, divided by hairlines: `<List><li>…</li></List>`. An empty list shows nothing. */
export function List({ className, ...props }: ComponentProps<"ul">) {
  return (
    <ul
      {...props}
      className={cx(
        "m-0 mb-5 list-none overflow-hidden rounded-xl border border-line bg-surface p-0 shadow-card empty:hidden",
        "[&>li]:flex [&>li]:flex-wrap [&>li]:items-center [&>li]:justify-between [&>li]:gap-x-4 [&>li]:gap-y-2 [&>li]:px-5 [&>li]:py-3.5",
        "[&>li+li]:border-t [&>li+li]:border-line [&>li>div>*]:block [&_span]:text-muted-foreground",
        className,
      )}
    />
  );
}
