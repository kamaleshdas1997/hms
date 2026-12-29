import type { ReactNode } from "react";
import { cx } from "./cx";

/** The title of a page, an optional line under it, and the buttons that belong to the page on the right. */
export function PageHeader({ title, description, actions, className }: { title: ReactNode; description?: ReactNode; actions?: ReactNode; className?: string }) {
  return (
    <div className={cx("mb-6 flex flex-wrap items-start justify-between gap-x-4 gap-y-3 border-b border-line pb-5", className)}>
      <div className="min-w-0">
        <h1 className="m-0 text-2xl font-semibold tracking-tight">{title}</h1>
        {description && <p className="m-0 mt-1.5 max-w-prose text-sm text-muted-foreground">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

/** A row of buttons. */
export function Actions({ className, children }: { className?: string; children: ReactNode }) {
  return <div className={cx("flex flex-wrap items-center gap-2", className)}>{children}</div>;
}
