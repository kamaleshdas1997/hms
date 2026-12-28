import Link from "next/link";
import type { ReactNode } from "react";
import { endSupportAction, logOutAction } from "@/app/actions";
import { planNotice } from "@/shared/access";
import { menuItems } from "@/shared/menu";
import { SUSPENDED_MESSAGE, type Actor } from "@/server/auth";
import { OfflineAccess } from "@/local/offline-access";
import { HotelSwitcher } from "./hotel-switcher";
import { SideNav, Sidebar } from "./sidebar";
import { LogoutButton } from "./logout-button";
import { SubmitButton } from "./form";

export function Shell({ actor, children }: { actor: Actor; children: ReactNode }) {
  const items = menuItems({
    isSuperUser: actor.isSuperUser,
    role: actor.hotel?.role ?? null,
    permissions: actor.permissions,
  });
  return (
    <div className="app">
      <Sidebar title={actor.isSuperUser ? "Super user" : (actor.hotel?.name ?? "Hotel management")} items={items}>
        {actor.hotels.length > 1 && <HotelSwitcher hotels={actor.hotels} current={actor.hotel?.id} />}
        <SideNav items={items} />
        <div className="account">
          <Link href="/change-password">Change password</Link>
          <Link href="/account/security">Two-step login</Link>
          <LogoutButton action={logOutAction} />
        </div>
      </Sidebar>
      <div className="content">
        {actor.hotel && actor.hotel.status === "active" && !actor.support && (
          <OfflineAccess who={{ userId: actor.userId, name: actor.name, hotelId: actor.hotel.id }} />
        )}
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
        {actor.plan && !actor.isSuperUser && planNotice(actor.plan, actor.hotel?.role === "owner" ? "owner" : "manager") && (
          <div className="notice warning" role="alert">{planNotice(actor.plan, actor.hotel?.role === "owner" ? "owner" : "manager")}</div>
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
      </div>
    </div>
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
