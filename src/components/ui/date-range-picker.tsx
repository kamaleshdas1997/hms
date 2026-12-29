"use client";

import { useState, useSyncExternalStore } from "react";
import { format } from "date-fns";
import { CalendarIcon } from "lucide-react";
import type { DateRange } from "react-day-picker";
import { Calendar } from "@/components/shadcn/calendar";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/shadcn/popover";
import { Button } from "./button";

const subscribeWide = (onChange: () => void) => {
  const query = window.matchMedia("(min-width: 48rem)");
  query.addEventListener("change", onChange);
  return () => query.removeEventListener("change", onChange);
};
/** Whether the screen is wide enough for two months side by side. A phone gets one. */
const useWide = () => useSyncExternalStore(subscribeWide, () => window.matchMedia("(min-width: 48rem)").matches, () => true);

/** A day as "2026-12-28", from the person's own calendar day, so that no time zone moves it. */
const toDay = (date: Date) => format(date, "yyyy-MM-dd");
const fromDay = (day: string) => {
  const [y, m, d] = day.split("-").map(Number);
  return new Date(y!, m! - 1, d!);
};
const show = (day: string) => format(fromDay(day), "d MMM yyyy");

/**
 * Picks the first and last day of a period on a calendar. The first click is the first day and the second the last; the
 * calendar closes when both are chosen. Days are "yyyy-mm-dd" text, as the reports use them.
 */
export function DateRangePicker({
  value, onChange, max, label = "Choose the days",
}: { value: { from: string; to: string }; onChange: (range: { from: string; to: string }) => void; max?: string; label?: string }) {
  const [open, setOpen] = useState(false);
  const wide = useWide();
  const selected: DateRange | undefined = value.from ? { from: fromDay(value.from), to: value.to ? fromDay(value.to) : undefined } : undefined;
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button variant="secondary" type="button" aria-label={label}>
          <CalendarIcon className="size-4" aria-hidden="true" />
          {value.from && value.to ? `${show(value.from)} to ${show(value.to)}` : "Choose the days"}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-auto max-w-[calc(100vw-1rem)] p-0">
        <Calendar
          mode="range"
          numberOfMonths={wide ? 2 : 1}
          defaultMonth={selected?.from}
          selected={selected}
          disabled={max ? { after: fromDay(max) } : undefined}
          onSelect={(range) => {
            if (!range?.from) return;
            const next = { from: toDay(range.from), to: toDay(range.to ?? range.from) };
            onChange(next);
            if (range.to && range.to.getTime() !== range.from.getTime()) setOpen(false);
          }}
        />
      </PopoverContent>
    </Popover>
  );
}

/**
 * Shows the period being looked at (a day, a week, a month, a financial year) and opens a calendar to move to another one:
 * the day that is clicked picks the period it falls in. The days of the period are shaded on the calendar.
 */
export function PeriodPicker({
  from, to, day, onPick, max, label = "Choose a day in the period",
}: { from: string; to: string; day: string; onPick: (day: string) => void; max?: string; label?: string }) {
  const [open, setOpen] = useState(false);
  const text = from === to ? show(from) : `${show(from)} to ${show(to)}`;
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button variant="secondary" type="button" aria-label={`${label}. Now: ${text}`}>
          <CalendarIcon className="size-4" aria-hidden="true" />
          {text}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-auto max-w-[calc(100vw-1rem)] p-0">
        <Calendar
          mode="single"
          captionLayout="dropdown"
          startMonth={new Date(2020, 0)}
          endMonth={max ? fromDay(max) : new Date(new Date().getFullYear() + 1, 11)}
          defaultMonth={fromDay(day)}
          selected={fromDay(day)}
          disabled={max ? { after: fromDay(max) } : undefined}
          modifiers={{ period: { from: fromDay(from), to: fromDay(to) } }}
          modifiersClassNames={{ period: "bg-accent text-accent-foreground" }}
          onSelect={(picked) => {
            if (!picked) return;
            onPick(toDay(picked));
            setOpen(false);
          }}
        />
      </PopoverContent>
    </Popover>
  );
}
