"use client";

import { addDays } from "@/shared/bookings";
import { rangeFor, rangeProblem, type RangeKind } from "@/shared/reports";
import { Button, DateRangePicker, Notice, PeriodPicker } from "@/components/ui";

export const KINDS: { kind: RangeKind; label: string }[] = [
  { kind: "day", label: "Day" }, { kind: "week", label: "Week" }, { kind: "month", label: "Month" }, { kind: "year", label: "Financial year" }, { kind: "custom", label: "Custom" },
];

/** Moves the anchor day by one period, so that "next" and "back" keep the kind of period. */
export function shift(kind: Exclude<RangeKind, "custom">, anchor: string, by: 1 | -1): string {
  const r = rangeFor(kind, anchor);
  return by === 1 ? addDays(r.to, 1) : addDays(r.from, -1);
}

/**
 * Chooses the period of a report: a day, a week, a month, a financial year or any days between two dates. Used by the
 * owner's report and the manager's.
 */
export function PeriodBar({ kind, onKind, custom, onCustom, range, day, today, onAnchor }: {
  kind: RangeKind;
  onKind: (kind: RangeKind) => void;
  custom: { from: string; to: string };
  onCustom: (range: { from: string; to: string }) => void;
  range: { from: string; to: string };
  day: string;
  today: string;
  onAnchor: (day: string) => void;
}) {
  const problem = kind === "custom" && custom.from ? rangeProblem(custom) : null;
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
      <div role="group" aria-label="Period" className="tabs mb-0">
        {KINDS.map((k) => (
          <Button variant="secondary" key={k.kind} type="button" aria-pressed={kind === k.kind} onClick={() => { onKind(k.kind); if (k.kind === "custom" && !custom.from) onCustom({ from: addDays(today, -29), to: today }); }}>
            {k.label}
          </Button>
        ))}
      </div>
      {kind !== "custom" ? (
        <div className="flex flex-wrap items-center gap-3">
          <Button variant="secondary" type="button" onClick={() => onAnchor(shift(kind, day, -1))}>Earlier</Button>{" "}
          <PeriodPicker from={range.from} to={range.to} day={day} max={today} onPick={onAnchor} />{" "}
          <Button variant="secondary" type="button" onClick={() => onAnchor(shift(kind, day, 1))}>Later</Button>
        </div>
      ) : (
        <div className="flex basis-full flex-wrap items-end gap-x-4">
          <DateRangePicker value={custom} onChange={onCustom} max={today} label="Choose the first and last day" />
          {problem && <Notice tone="error" role="alert">{problem}</Notice>}
        </div>
      )}
    </div>
  );
}
