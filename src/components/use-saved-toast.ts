"use client";

import { useEffect } from "react";
import { toast } from "sonner";

/** Shows a "Saved." toast each time a form's `done` stamp changes to a new value. */
export function useSavedToast(done: number | undefined) {
  useEffect(() => {
    if (done) toast.success("Saved.");
  }, [done]);
}
