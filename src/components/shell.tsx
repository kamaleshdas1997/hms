import Link from "next/link";
import type { ReactNode } from "react";
import { logOutAction, selectHotelAction } from "@/app/actions";
import { canEditManagerPermissions } from "@/shared/permissions";
import type { Actor } from "@/server/auth";
import { SubmitButton } from "./form";

/** The menu shows only what the person may open. The server checks again on each page. */
function menuFor(actor: Actor) {
  if (actor.isSuperUser) {
    return [
      { href: "/admin/hotels", label: "Hotels" },
      { href: "/admin/hotels/new", label: "Add a hotel" },
    ];
  }
  return [
    { href: "/hotel", label: "Home", show: true },
    { href: "/hotel/managers", label: "Managers", show: actor.permissions.has("staff.manage") },
    {
      href: "/hotel/permissions",
      label: "Manager permissions",
      show: canEditManagerPermissions(actor.hotel?.role ?? null),
    },
  ].filter((item) => item.show);
}

export function Shell({ actor, children }: { actor: Actor; children: ReactNode }) {
  return (
    <>
      <header>
        <strong>{actor.isSuperUser ? "Super user" : (actor.hotel?.name ?? "Hotel management")}</strong>
        {actor.hotels.length > 1 && (
          <form action={selectHotelAction} className="switcher">
            <select name="hotelId" aria-label="Switch hotel" defaultValue={actor.hotel?.id} key={actor.hotel?.id}>
              {actor.hotels.map((h) => (
                <option key={h.id} value={h.id}>
                  {h.name}
                </option>
              ))}
            </select>
            <SubmitButton className="secondary">Switch</SubmitButton>
          </form>
        )}
        <nav aria-label="Main">
          {menuFor(actor).map((item) => (
            <Link key={item.href} href={item.href}>
              {item.label}
            </Link>
          ))}
        </nav>
        <div className="account">
          <Link href="/change-password">Change password</Link>
          <form action={logOutAction}>
            <SubmitButton className="secondary">Log out</SubmitButton>
          </form>
        </div>
      </header>
      <main>{children}</main>
    </>
  );
}

export function NoAccess() {
  return (
    <>
      <h1>You do not have access to this page</h1>
      <p>Ask the hotel owner if you need it.</p>
    </>
  );
}
