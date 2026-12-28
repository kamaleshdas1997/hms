"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useId, useState, useSyncExternalStore, type ReactNode } from "react";
import type { MenuItem } from "@/shared/menu";
import { cx } from "@/components/ui";
import { SHOW_OFFLINE } from "@/shared/features";

/** The link for the page you are on. For a page below a link (a room's page) the nearest link is the one. */
function currentHref(items: MenuItem[], pathname: string): string | undefined {
  return items
    .filter((item) => pathname === item.href || pathname.startsWith(`${item.href}/`))
    .sort((a, b) => b.href.length - a.href.length)[0]?.href;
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
  "flex min-h-11 items-center rounded-lg px-3 text-sm font-medium text-ink no-underline transition-colors hover:bg-wash";
const linkCurrent = "bg-accent-50 font-semibold text-accent-700 shadow-[inset_3px_0_0_var(--color-accent-600)] hover:bg-accent-50";

/**
 * The left column. On a phone it shrinks to a bar with the hotel name, the links that are used most move to a bar at the
 * bottom, and its More button opens the whole menu over the page. The menu closes when a link is followed.
 */
export function Sidebar({ title, items, children }: { title: string; items: MenuItem[]; children: ReactNode }) {
  const pathname = usePathname();
  // Remembers the page the menu was opened on, so that moving to another page closes it without an effect.
  const [openOn, setOpenOn] = useState<string | null>(null);
  const open = openOn === pathname;
  const bodyId = useId();
  const here = currentHref(items, pathname);
  return (
    <>
      <aside
        data-open={open}
        className={cx(
          "z-10 flex flex-col border-b border-line bg-surface",
          "max-md:sticky max-md:top-0 max-md:data-[open=true]:fixed max-md:data-[open=true]:inset-x-0 max-md:data-[open=true]:top-0 max-md:data-[open=true]:bottom-[calc(4.25rem+env(safe-area-inset-bottom))] max-md:data-[open=true]:overflow-hidden",
          "md:sticky md:top-0 md:h-dvh md:border-b-0 md:border-r",
        )}
      >
        <div className="flex items-center justify-between gap-3 px-4 py-3 md:px-5 md:pb-2 md:pt-5">
          <strong className="text-base font-semibold leading-6 text-ink">{title}</strong>
          {SHOW_OFFLINE && <ConnectionChip />}
        </div>
        <div
          id={bodyId}
          className={cx("min-h-0 flex-1 flex-col gap-5 overflow-y-auto px-3 pb-4 pt-2", open ? "flex" : "hidden md:flex")}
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
        className="fixed inset-x-0 bottom-0 z-20 flex border-t border-line bg-surface pb-[env(safe-area-inset-bottom)] md:hidden"
      >
        {items
          .filter((item) => item.quick)
          .map((item) => (
            <Link
              key={item.href}
              href={item.href}
              aria-current={item.href === here ? "page" : undefined}
              className={cx(
                "flex min-h-17 min-w-0 flex-1 items-center justify-center px-1 text-sm font-semibold no-underline",
                item.href === here ? "bg-accent-50 text-accent-700 shadow-[inset_0_3px_0_var(--color-accent-600)]" : "text-accent-700",
              )}
            >
              {item.label}
            </Link>
          ))}
        <button
          type="button"
          data-testid="more-menu"
          aria-expanded={open}
          aria-controls={bodyId}
          onClick={() => setOpenOn(open ? null : pathname)}
          className={cx(
            "flex min-h-17 min-w-0 flex-1 cursor-pointer items-center justify-center border-0 px-1 text-sm font-semibold",
            open ? "bg-accent-50 text-accent-700 shadow-[inset_0_3px_0_var(--color-accent-600)]" : "bg-transparent text-accent-700",
          )}
        >
          More
        </button>
      </div>
    </>
  );
}

/** The links, under their headings. */
export function SideNav({ items }: { items: MenuItem[] }) {
  const here = currentHref(items, usePathname());
  return (
    <nav aria-label="Main" className="flex flex-col items-stretch">
      {items.map((item, i) => (
        <span key={item.href} className="flex flex-col">
          {item.group !== items[i - 1]?.group && (
            <span className={cx("px-3 pb-1 text-xs font-semibold uppercase tracking-wider text-muted-foreground", i > 0 && "pt-4")}>{item.group}</span>
          )}
          <Link href={item.href} aria-current={item.href === here ? "page" : undefined} className={cx(linkBase, item.href === here && linkCurrent)}>
            {item.label}
          </Link>
        </span>
      ))}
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
