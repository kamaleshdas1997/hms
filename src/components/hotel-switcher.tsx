"use client";

import { selectHotelAction } from "@/app/actions";
import { listUsers, unlocked } from "@/local/vault";
import { SubmitButton } from "./form";
import { Select } from "./ui";

/** Moving to another hotel is held back while this device still has changes to send for this one. */
export function HotelSwitcher({ hotels, current }: { hotels: { id: string; name: string }[]; current?: string }) {
  return (
    <form
      action={selectHotelAction}
      className="flex items-center gap-2"
      onSubmit={async (event) => {
        const form = event.currentTarget;
        if (form.dataset.checked === "yes") return;
        event.preventDefault();
        const open = unlocked();
        const users = await listUsers().catch(() => []);
        const waiting = Math.max(open ? await open.db.outbox.count() : 0, ...users.map((u) => u.pending), 0);
        if (waiting > 0) {
          alert(`${waiting} ${waiting === 1 ? "change has" : "changes have"} not synced yet. Wait until nothing is waiting, then switch hotel.`);
          return;
        }
        form.dataset.checked = "yes";
        form.requestSubmit();
      }}
    >
      <Select name="hotelId" aria-label="Switch hotel" defaultValue={current} key={current} className="min-w-0 flex-1">
        {hotels.map((h) => (
          <option key={h.id} value={h.id}>
            {h.name}
          </option>
        ))}
      </Select>
      <SubmitButton variant="secondary">Switch</SubmitButton>
    </form>
  );
}
