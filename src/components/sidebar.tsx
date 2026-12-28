"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useId, useState, useSyncExternalStore, type ReactNode } from "react";
import type { MenuItem } from "@/shared/menu";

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
    <span className={online ? "conn-chip" : "conn-chip offline"} role="status">
      {online ? "Online" : "Offline"}
    </span>
  );
}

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
      <aside className="sidebar" data-open={open}>
        <div className="side-top">
          <strong className="side-title">{title}</strong>
          <ConnectionChip />
        </div>
        <div className="side-body" id={bodyId}>
          {children}
          <p className="offline-note">
            <strong>Offline-ready</strong> All changes save to this device first.
          </p>
        </div>
      </aside>
      <div role="group" aria-label="Quick links" className="bottom-bar">
        {items
          .filter((item) => item.quick)
          .map((item) => (
            <Link key={item.href} href={item.href} aria-current={item.href === here ? "page" : undefined}>
              {item.label}
            </Link>
          ))}
        <button type="button" aria-expanded={open} aria-controls={bodyId} onClick={() => setOpenOn(open ? null : pathname)}>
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
    <nav aria-label="Main">
      {items.map((item, i) => (
        <span key={item.href} className="nav-item">
          {item.group !== items[i - 1]?.group && <span className="nav-group">{item.group}</span>}
          <Link href={item.href} aria-current={item.href === here ? "page" : undefined}>
            {item.label}
          </Link>
        </span>
      ))}
    </nav>
  );
}
