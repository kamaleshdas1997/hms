import type { Metadata } from "next";
import { Desk } from "./desk";

export const metadata: Metadata = { title: "Front desk" };

/**
 * The front desk. It holds nothing about anyone: it is the same for every login, so the
 * service worker can keep it on the device. The data comes from the device's own database.
 */
export default function DeskPage() {
  return <Desk />;
}
