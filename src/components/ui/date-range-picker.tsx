"use client";

import { useState } from "react";
import { format } from "date-fns";
import { CalendarIcon } from "lucide-react";
import type { DateRange } from "react-day-picker";
import { Calendar } from "@/components/shadcn/calendar";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/shadcn/popover";
import { Button } from "./button";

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
  const selected: DateRange | undefined = value.from ? { from: fromDay(value.from), to: value.to ? fromDay(value.to) : undefined } : undefined;
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button variant="secondary" type="button" aria-label={label}>
          <CalendarIcon className="size-4" aria-hidden="true" />
          {value.from && value.to ? `${show(value.from)} to ${show(value.to)}` : "Choose the days"}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-auto p-0">
        <Calendar
          mode="range"
          numberOfMonths={2}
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
