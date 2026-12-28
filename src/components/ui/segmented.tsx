"use client";

import { ToggleGroup, ToggleGroupItem } from "@/components/shadcn/toggle-group";

/** A short choice shown as joined buttons, like cash, UPI or card. One is always chosen. */
export function Segmented<T extends string>({
  label, value, onChange, options,
}: { label: string; value: T; onChange: (value: T) => void; options: readonly { value: T; label: string }[] }) {
  return (
    <div className="mb-4">
      <span className="mb-1 block text-sm font-semibold">{label}</span>
      <ToggleGroup
        type="single" variant="outline" aria-label={label} value={value} className="w-full"
        onValueChange={(next) => { if (next) onChange(next as T); }}
      >
        {options.map((o) => (
          <ToggleGroupItem key={o.value} value={o.value} className="min-h-11 flex-1 md:min-h-9">{o.label}</ToggleGroupItem>
        ))}
      </ToggleGroup>
    </div>
  );
}
