"use client";

import { useTransition } from "react";
import { RefreshCw } from "lucide-react";
import { toast } from "sonner";
import { refreshRoomsAction } from "@/app/actions";
import { refreshLocalData } from "@/local/prime";
import { Button } from "@/components/ui";

/**
 * Works the rooms out again from the hotel's details, and brings this device's copy up to date. Use it after the hotel's GST
 * registration or its check-in and checkout times change.
 */
export function RefreshRoomsButton() {
  const [pending, start] = useTransition();
  return (
    <Button
      type="button"
      variant="secondary"
      disabled={pending}
      onClick={() =>
        start(async () => {
          const result = await refreshRoomsAction();
          if (result.error || !result.done) return void toast.error(result.error ?? "The rooms could not be refreshed.");
          const { rated, cleared, gstRegistered } = result.done;
          // The device keeps its own copy of the rooms and the hotel's details, which the front desk reads.
          await refreshLocalData({ force: true }).catch(() => {});
          if (!gstRegistered) {
            return void toast.info("The hotel is not GST registered, so no GST is charged. Add the GSTIN in Hotel details, then refresh again.");
          }
          const parts = [
            rated ? `${rated} ${rated === 1 ? "room" : "rooms"} with no GST rate now ${rated === 1 ? "uses" : "use"} the usual rate for ${rated === 1 ? "its" : "their"} price.` : "Every room already has its GST rate.",
            cleared ? `${cleared} ${cleared === 1 ? "room" : "rooms"} now use the hotel's check-in and checkout times.` : "",
            "New bookings and bills use this. Bookings already made keep their prices.",
          ].filter(Boolean);
          toast.success(parts.join(" "));
        })
      }
    >
      <RefreshCw className={pending ? "size-4 animate-spin" : "size-4"} aria-hidden="true" />
      {pending ? "Refreshing…" : "Refresh"}
    </Button>
  );
}
