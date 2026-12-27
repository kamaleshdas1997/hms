"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useId, useState, type ReactNode } from "react";
import type { MenuItem } from "@/shared/menu";

/**
 * The left column. On a phone it shrinks to a bar with a Menu button, and the menu opens under it and closes
 * again when a link is followed.
 */
export function Sidebar({ title, children }: { title: string; children: ReactNode }) {
  const pathname = usePathname();
  // Remembers the page the menu was opened on, so that moving to another page closes it without an effect.
  const [openOn, setOpenOn] = useState<string | null>(null);
  const open = openOn === pathname;
  const bodyId = useId();
  return (
    <aside className="sidebar" data-open={open}>
      <div className="side-top">
        <strong className="side-title">{title}</strong>
        <button
          type="button"
          className="secondary menu-toggle"
          aria-expanded={open}
          aria-controls={bodyId}
          onClick={() => setOpenOn(open ? null : pathname)}
        >
          {open ? "Close" : "Menu"}
        </button>
      </div>
      <div className="side-body" id={bodyId}>
        {children}
      </div>
    </aside>
  );
}

/** The links. The one for the page you are on is marked, and for a page below it (a hotel's page) the nearest one is. */
export function SideNav({ items }: { items: MenuItem[] }) {
  const pathname = usePathname();
  const here = items
    .filter((item) => pathname === item.href || pathname.startsWith(`${item.href}/`))
    .sort((a, b) => b.href.length - a.href.length)[0]?.href;
  return (
    <nav aria-label="Main">
      {items.map((item) => (
        <Link key={item.href} href={item.href} aria-current={item.href === here ? "page" : undefined}>
          {item.label}
        </Link>
      ))}
    </nav>
  );
}
