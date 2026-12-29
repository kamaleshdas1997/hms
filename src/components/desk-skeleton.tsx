"use client";

import { useSyncExternalStore } from "react";
import { SkeletonPanel, type PanelKind } from "./skeleton";

const subscribe = (onChange: () => void) => {
  window.addEventListener("hashchange", onChange);
  return () => window.removeEventListener("hashchange", onChange);
};
const hashNow = () => window.location.hash.replace(/^#/, "");

/** The shape and the words of the front desk view that is opening, from the part of the address after the #. */
export function deskLoadingFor(hash: string): { kind: PanelKind; label: string } {
  if (hash === "bookings") return { kind: "table", label: "Opening bookings…" };
  if (hash.startsWith("booking/")) return { kind: "booking", label: "Opening the booking…" };
  if (hash === "calendar") return { kind: "calendar", label: "Opening the calendar…" };
  if (hash === "rooms") return { kind: "tiles", label: "Opening room status…" };
  if (hash === "reports") return { kind: "report", label: "Opening reports…" };
  return { kind: "today", label: "Opening Today…" };
}

/**
 * What shows while the front desk opens: the shape of the view the address asks for, so that Bookings loads as a table,
 * the calendar as a grid and Reports as figures, and not one shape for all of them.
 */
export function DeskSkeleton() {
  const hash = useSyncExternalStore(subscribe, hashNow, () => "");
  const { kind, label } = deskLoadingFor(hash);
  return <SkeletonPanel kind={kind} label={label} />;
}
