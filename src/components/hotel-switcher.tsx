"use client";

import { selectHotelAction } from "@/app/actions";
import { listUsers, unlocked } from "@/local/vault";
import { SubmitButton } from "./form";

/** Moving to another hotel is held back while this device still has changes to send for this one. */
export function HotelSwitcher({ hotels, current }: { hotels: { id: string; name: string }[]; current?: string }) {
  return (
    <form
      action={selectHotelAction}
      className="switcher"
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
      <select name="hotelId" aria-label="Switch hotel" defaultValue={current} key={current}>
        {hotels.map((h) => (
          <option key={h.id} value={h.id}>
            {h.name}
          </option>
        ))}
      </select>
      <SubmitButton className="secondary">Switch</SubmitButton>
    </form>
  );
}
