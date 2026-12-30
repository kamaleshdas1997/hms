import type { ReactNode } from "react";
import { getAppSettings } from "@/server/app-settings";
import { requireActor } from "@/server/request";
import { Shell } from "./shell";

/**
 * Used by the layouts of the pages that need a login. A layout stays on screen while you move between its pages, so the
 * menu is not drawn again and only the page beside it shows its loading shapes.
 */
export async function AppShell({ children }: { children: ReactNode }) {
  const actor = await requireActor();
  return <Shell actor={actor} app={await getAppSettings(actor)}>{children}</Shell>;
}
