import type { ReactNode } from "react";
import { cx } from "./cx";

/** One figure with its caption, for the top of a page: `<StatCard label="Arrivals today" value={3} />`. */
export function StatCard({ label, value, note, className }: { label: string; value: ReactNode; note?: ReactNode; className?: string }) {
  return (
    <div className={cx("min-w-0 rounded-xl border border-line bg-card p-4 shadow-card", className)}>
      <p className="m-0 text-sm text-muted-foreground">{label}</p>
      <p className="m-0 mt-1 text-2xl font-semibold leading-8 tracking-tight">{value}</p>
      {note && <p className="m-0 mt-1 text-xs text-muted-foreground">{note}</p>}
    </div>
  );
}

/** Stat cards in a row that wraps: two across on a phone, four on a desktop. */
export function StatGrid({ children }: { children: ReactNode }) {
  return <div className="mb-6 grid grid-cols-2 gap-3 lg:grid-cols-4">{children}</div>;
}
