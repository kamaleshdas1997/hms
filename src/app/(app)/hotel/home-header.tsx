"use client";

import { useSyncExternalStore } from "react";
import { Clock, Plus } from "lucide-react";
import { LinkButton, PageHeader } from "@/components/ui";

const subscribe = (onChange: () => void) => {
  const timer = setInterval(onChange, 1000);
  return () => clearInterval(timer);
};
/** The whole second the device's clock is at. The server has no device clock, so it sends 0 and the page fills in once it opens. */
const now = () => Math.floor(Date.now() / 1000);

const greetingFor = (hour: number) => (hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening");

/** The title of Home: a greeting for the time of day on this device, and a clock that runs. */
export function HomeHeader({ name, canBook }: { name: string; canBook: boolean }) {
  const seconds = useSyncExternalStore(subscribe, now, () => 0);
  const date = seconds ? new Date(seconds * 1000) : null;
  return (
    <PageHeader
      title={date ? `${greetingFor(date.getHours())}, ${name}` : `Hello, ${name}`}
      actions={
        <>
          <div className="flex items-center gap-2.5 rounded-lg border border-line bg-card px-3.5 py-1.5 shadow-sm" aria-label="The time on this device">
            <Clock className="size-4 text-muted-foreground" aria-hidden="true" />
            <div className="leading-tight">
              <strong className="block text-base font-semibold tabular-nums">
                {date ? date.toLocaleTimeString([], { hour: "numeric", minute: "2-digit", second: "2-digit", hour12: true }) : "--:--:--"}
              </strong>
              <span className="block text-xs text-muted-foreground">
                {date ? date.toLocaleDateString([], { weekday: "long", day: "numeric", month: "long" }) : " "}
              </span>
            </div>
          </div>
          {canBook && <LinkButton href="/desk#booking/new"><Plus className="size-4" aria-hidden="true" />New booking</LinkButton>}
        </>
      }
    />
  );
}
