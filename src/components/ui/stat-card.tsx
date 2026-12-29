import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import { cx } from "./cx";

/** One figure with its caption, for the top of a page: `<StatCard label="Arrivals today" value={3} icon={LogIn} />`. */
export function StatCard({ label, value, note, icon: Icon, className }: { label: string; value: ReactNode; note?: ReactNode; icon?: LucideIcon; className?: string }) {
  return (
    <div className={cx("min-w-0 rounded-xl border border-line bg-card p-4 shadow-sm transition-shadow hover:shadow-md", className)}>
      <div className="flex items-start justify-between gap-3">
        <p className="m-0 text-sm font-medium text-muted-foreground">{label}</p>
        {Icon && (
          <span aria-hidden="true" className="grid size-8 flex-none place-items-center rounded-lg bg-secondary text-foreground">
            <Icon className="size-4" />
          </span>
        )}
      </div>
      <p className="m-0 mt-2 text-3xl font-semibold leading-9 tracking-tight">{value}</p>
      {note && <p className="m-0 mt-1 text-xs text-muted-foreground">{note}</p>}
    </div>
  );
}

/** Stat cards in a row that wraps: two across on a phone, four on a desktop. */
export function StatGrid({ children }: { children: ReactNode }) {
  return <div className="mb-6 grid grid-cols-2 gap-3 lg:grid-cols-4">{children}</div>;
}
