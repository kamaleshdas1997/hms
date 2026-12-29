import type { ReactNode } from "react";
import { AppShell } from "@/components/app-shell";

/**
 * One layout for the pages that have the menu: Home and the hotel's pages, the front desk and the app owner's pages. A
 * layout stays on screen while you move between its pages, so the menu does not go away and come back: only the part
 * beside it shows its loading shape. (The folder name in brackets is not part of any address.)
 *
 * OFFLINE MODE IS OFF. The front desk used to sit outside this layout, a page that asked nothing of the server, so that the
 * service worker could keep it on the device. Now it has the menu and the person's name. To bring offline mode back, move
 * src/app/(app)/desk to src/app/desk, make its page ask for no login (see git history), and keep it out of this layout.
 */
export default function Layout({ children }: { children: ReactNode }) {
  return <AppShell>{children}</AppShell>;
}
