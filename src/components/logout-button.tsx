"use client";

import { useFormStatus } from "react-dom";
import { listUsers, lock, unlocked } from "@/local/vault";
import { Button } from "./ui";

function PendingButton() {
  const { pending } = useFormStatus();
  return (
    <Button type="submit" variant="secondary" className="w-full" disabled={pending}>
      Log out
    </Button>
  );
}

/** Logging out first warns about changes that have not reached the server, and locks the device's data. */
export function LogoutButton({ action }: { action: () => Promise<void> }) {
  return (
    <form
      action={action}
      onSubmit={async (event) => {
        // Decide before the server action runs. The check reads the device's own records.
        if ((event.currentTarget as HTMLFormElement).dataset.checked === "yes") return;
        event.preventDefault();
        const form = event.currentTarget as HTMLFormElement;
        const open = unlocked();
        const users = await listUsers().catch(() => []);
        const waiting = Math.max(open ? await open.db.outbox.count() : 0, ...users.map((u) => u.pending), 0);
        if (waiting > 0 && !confirm(`${waiting} ${waiting === 1 ? "change has" : "changes have"} not synced yet. They stay safely on this device and are sent the next time you log in here with the internet on. Log out anyway?`)) return;
        lock();
        form.dataset.checked = "yes";
        form.requestSubmit();
      }}
    >
      <PendingButton />
    </form>
  );
}
