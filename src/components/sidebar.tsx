"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useId, useState, useSyncExternalStore, type ReactNode } from "react";
import {
  BarChart3, BedDouble, BookText, CalendarCheck, CalendarDays, ChevronDown, CreditCard, DoorOpen, History, Home, Hotel,
  Inbox, type LucideIcon, Menu, Plus, Settings, ShieldCheck, Smartphone, Users, X,
} from "lucide-react";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/shadcn/collapsible";
import type { MenuItem } from "@/shared/menu";
import { SHOW_OFFLINE } from "@/shared/features";
import { cx } from "@/components/ui";

const ICONS: Record<string, LucideIcon> = {
  home: Home, today: CalendarCheck, bookings: BookText, plus: Plus, calendar: CalendarDays, bed: BedDouble, chart: BarChart3,
  door: DoorOpen, settings: Settings, device: Smartphone, inbox: Inbox, history: History, card: CreditCard, users: Users,
  shield: ShieldCheck, hotel: Hotel,
};
const iconOf = (name: string): LucideIcon => ICONS[name] ?? Home;

function subscribeHash(onChange: () => void) {
  window.addEventListener("hashchange", onChange);
  return () => window.removeEventListener("hashchange", onChange);
}
/** The part of the address after the #, which chooses the view of the front desk. */
const useHash = () => useSyncExternalStore(subscribeHash, () => window.location.hash.replace(/^#/, ""), () => "");

/**
 * The front desk is one page with several views. This says which menu address a view belongs to: a booking that is open
 * belongs to Bookings, and the page with no view chosen is Today.
 */
function deskAddress(hash: string): string {
  if (hash === "" || hash === "today") return "/desk#today";
  if (hash === "booking/new" || hash.startsWith("booking/new/")) return "/desk#booking/new";
  if (hash === "bookings" || hash.startsWith("booking/")) return "/desk#bookings";
  return `/desk#${hash}`;
}

/** The link for the page you are on. For a page below a link (a room's page) the nearest link is the one. */
function currentHref(items: MenuItem[], pathname: string, hash: string): string | undefined {
  if (pathname === "/desk") {
    const wanted = deskAddress(hash);
    return items.find((item) => item.href === wanted)?.href;
  }
  return items
    .filter((item) => !item.href.includes("#") && (pathname === item.href || pathname.startsWith(`${item.href}/`)))
    .sort((a, b) => b.href.length - a.href.length)[0]?.href;
}

/**
 * A link to a view of the front desk, while the front desk is already open, only changes the part after the #. Going
 * through the router would ask the server for the whole page again (its login check, its menu) on every click, and the
 * router changes the address without telling the page, so nothing would move. Setting the hash does both at once.
 */
function stayOnPage(event: React.MouseEvent, href: string, pathname: string) {
  const [path, hash] = href.split("#");
  if (hash === undefined || path !== pathname) return;
  if (event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return;
  event.preventDefault();
  window.location.hash = hash;
}

function subscribe(onChange: () => void) {
  window.addEventListener("online", onChange);
  window.addEventListener("offline", onChange);
  return () => {
    window.removeEventListener("online", onChange);
    window.removeEventListener("offline", onChange);
  };
}

/** Whether the browser has a connection. It says nothing about changes waiting to be sent: the front desk shows those. */
function ConnectionChip() {
  const online = useSyncExternalStore(subscribe, () => navigator.onLine, () => true);
  return (
    <span
      role="status"
      className={cx(
        "rounded-full px-2.5 py-0.5 text-xs font-semibold leading-5",
        online ? "bg-accent-100 text-accent-900" : "border border-warn-300 bg-warn-50 text-warn-800",
      )}
    >
      {online ? "Online" : "Offline"}
    </span>
  );
}

const linkBase =
  "group flex min-h-10 items-center gap-3 rounded-lg px-3 text-sm font-medium text-muted-foreground no-underline transition-colors hover:bg-secondary hover:text-foreground";
const linkCurrent = "bg-primary text-primary-foreground shadow-sm hover:bg-primary hover:text-primary-foreground";

/** The initials of a name, for the round badge. */
const initials = (name: string) => name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]!.toUpperCase()).join("") || "H";

/**
 * The left column. On a phone it shrinks to a bar with the hotel name, the links that are used most move to a bar at the
 * bottom, and its Menu button opens the whole menu over the page. The menu closes when a link is followed.
 */
export function Sidebar({ title, subtitle, items, children }: { title: string; subtitle?: string; items: MenuItem[]; children: ReactNode }) {
  const pathname = usePathname();
  const hash = useHash();
  // Remembers the page the menu was opened on, so that moving to another page closes it without an effect.
  const [openOn, setOpenOn] = useState<string | null>(null);
  const place = `${pathname}#${hash}`;
  const open = openOn === place;
  const bodyId = useId();
  const here = currentHref(items, pathname, hash);
  return (
    <>
      <aside
        data-open={open}
        className={cx(
          "z-10 flex flex-col border-b border-line bg-card",
          "max-md:sticky max-md:top-0 max-md:data-[open=true]:fixed max-md:data-[open=true]:inset-x-0 max-md:data-[open=true]:top-0 max-md:data-[open=true]:bottom-[calc(4.25rem+env(safe-area-inset-bottom))] max-md:data-[open=true]:overflow-hidden",
          "md:sticky md:top-0 md:h-dvh md:border-b-0 md:border-r",
        )}
      >
        <div className="flex items-center gap-3 px-4 py-3 md:px-5 md:py-5">
          <span aria-hidden="true" className="grid size-10 flex-none place-items-center rounded-xl bg-primary text-sm font-semibold text-primary-foreground">
            {initials(title)}
          </span>
          <div className="min-w-0 flex-1">
            <strong className="block truncate text-sm font-semibold leading-5 text-foreground">{title}</strong>
            {subtitle && <span className="block truncate text-xs leading-4 text-muted-foreground">{subtitle}</span>}
          </div>
          {SHOW_OFFLINE && <ConnectionChip />}
          <button
            type="button"
            aria-expanded={open}
            aria-controls={bodyId}
            aria-label={open ? "Close the menu" : "Open the menu"}
            onClick={() => setOpenOn(open ? null : place)}
            className="grid size-10 flex-none cursor-pointer place-items-center rounded-lg border border-line bg-card text-foreground md:hidden"
          >
            {open ? <X className="size-5" /> : <Menu className="size-5" />}
          </button>
        </div>
        <div
          id={bodyId}
          className={cx("min-h-0 flex-1 flex-col gap-5 overflow-y-auto px-3 pb-4 pt-1", open ? "flex" : "hidden md:flex")}
        >
          {children}
          {SHOW_OFFLINE && (
            <p className="m-0 rounded-lg bg-accent-50 px-3 py-2.5 text-xs leading-5 text-accent-900">
              <strong className="block text-xs">Offline-ready</strong> All changes save to this device first.
            </p>
          )}
        </div>
      </aside>
      <div
        role="group"
        aria-label="Quick links"
        className="fixed inset-x-0 bottom-0 z-20 flex border-t border-line bg-card pb-[env(safe-area-inset-bottom)] md:hidden"
      >
        {items
          .filter((item) => item.quick)
          .map((item) => {
            const Icon = iconOf(item.icon);
            return (
              <Link
                key={item.href}
                href={item.href}
                onClick={(e) => stayOnPage(e, item.href, pathname)}
                aria-current={item.href === here ? "page" : undefined}
                className={cx(
                  "flex min-h-16 min-w-0 flex-1 flex-col items-center justify-center gap-1 px-1 text-xs font-medium no-underline",
                  item.href === here ? "text-foreground shadow-[inset_0_2px_0_var(--primary)]" : "text-muted-foreground",
                )}
              >
                <Icon className="size-5" aria-hidden="true" />
                {item.label}
              </Link>
            );
          })}
        <button
          type="button"
          data-testid="more-menu"
          aria-expanded={open}
          aria-controls={bodyId}
          onClick={() => setOpenOn(open ? null : place)}
          className={cx(
            "flex min-h-16 min-w-0 flex-1 cursor-pointer flex-col items-center justify-center gap-1 border-0 bg-transparent px-1 text-xs font-medium",
            open ? "text-foreground shadow-[inset_0_2px_0_var(--primary)]" : "text-muted-foreground",
          )}
        >
          <Menu className="size-5" aria-hidden="true" />
          More
        </button>
      </div>
    </>
  );
}

/** The links, in their categories. A category folds away with the arrow beside its name. */
export function SideNav({ items }: { items: MenuItem[] }) {
  const pathname = usePathname();
  const hash = useHash();
  const here = currentHref(items, pathname, hash);
  const groups = [...new Set(items.map((item) => item.group))];
  const [closed, setClosed] = useState<Record<string, boolean>>({});
  return (
    <nav aria-label="Main" className="flex flex-col items-stretch gap-1">
      {groups.map((group) => {
        const inGroup = items.filter((item) => item.group === group);
        const holdsHere = inGroup.some((item) => item.href === here);
        return (
          <Collapsible
            key={group}
            open={holdsHere || !closed[group]}
            onOpenChange={(next) => setClosed((c) => ({ ...c, [group]: !next }))}
            className="flex flex-col"
          >
            <CollapsibleTrigger className="flex min-h-8 w-full cursor-pointer items-center justify-between rounded-md border-0 bg-transparent px-3 pt-2 text-left text-xs font-semibold uppercase tracking-wider text-muted-foreground hover:text-foreground [&[data-state=open]>svg]:rotate-0 [&>svg]:-rotate-90 [&>svg]:transition-transform">
              {group}
              <ChevronDown className="size-3.5" aria-hidden="true" />
            </CollapsibleTrigger>
            <CollapsibleContent className="flex flex-col gap-0.5 pt-1">
              {inGroup.map((item) => {
                const Icon = iconOf(item.icon);
                return (
                  <Link key={item.href} href={item.href} onClick={(e) => stayOnPage(e, item.href, pathname)} aria-current={item.href === here ? "page" : undefined} className={cx(linkBase, item.href === here && linkCurrent)}>
                    <Icon className="size-4 flex-none" aria-hidden="true" />
                    {item.label}
                  </Link>
                );
              })}
            </CollapsibleContent>
          </Collapsible>
        );
      })}
    </nav>
  );
}

/** A link in the account part at the bottom of the menu. */
export function AccountLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <Link href={href} className={linkBase}>
      {children}
    </Link>
  );
}
