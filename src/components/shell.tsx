import Link from "next/link";
import type { ReactNode } from "react";
import { endSupportAction, logOutAction, selectHotelAction } from "@/app/actions";
import { menuItems } from "@/shared/menu";
import { SUSPENDED_MESSAGE, type Actor } from "@/server/auth";
import { PrimeOfflineData } from "@/local/prime";
import { SyncStatus } from "@/local/sync-status";
import { SubmitButton } from "./form";

export function Shell({ actor, children }: { actor: Actor; children: ReactNode }) {
  return (
    <>
      {actor.hotel && actor.hotel.status === "active" && <PrimeOfflineData />}
      {actor.hotel && actor.hotel.status === "active" && <SyncStatus />}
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
          {menuItems({
            isSuperUser: actor.isSuperUser,
            role: actor.hotel?.role ?? null,
            permissions: actor.permissions,
          }).map((item) => (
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
      {actor.support && actor.hotel && (
        <div className="support-banner" role="status">
          <span>
            Support access to <strong>{actor.hotel.name}</strong>. You act as its owner, and every
            change is logged under your name. Reason: {actor.support.reason}
          </span>
          <form action={endSupportAction}>
            <SubmitButton className="secondary">End support access</SubmitButton>
          </form>
        </div>
      )}
      <main>
        {actor.hotel?.status === "suspended" && !actor.isSuperUser ? (
          <>
            <h1>{actor.hotel.name} is suspended</h1>
            <p>{SUSPENDED_MESSAGE}</p>
          </>
        ) : (
          children
        )}
      </main>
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
