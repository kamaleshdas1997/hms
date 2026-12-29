import type { ReactNode } from "react";
import { AppShell } from "@/components/app-shell";
import { SHOW_OFFLINE } from "@/shared/features";

/**
 * OFFLINE MODE IS OFF: the front desk sits in the same page as the rest of the app, with the menu on the left, where its
 * views (Today, Bookings, Calendar, Room status, Reports) are links. With offline mode on the desk page asks nothing of the
 * server and has no menu around it, so that the service worker can keep it on the device.
 */
export default function Layout({ children }: { children: ReactNode }) {
  return SHOW_OFFLINE ? children : <AppShell>{children}</AppShell>;
}
