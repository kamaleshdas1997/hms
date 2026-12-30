import type { ReactNode } from "react";
import { endSupportAction, logOutAction } from "@/app/actions";
import { planNotice } from "@/shared/access";
import { menuItems } from "@/shared/menu";
import { SUSPENDED_MESSAGE, type Actor } from "@/server/auth";
import type { AppSettings } from "@/shared/app-settings";
import { OfflineAccess } from "@/local/offline-access";
import { HotelSwitcher } from "./hotel-switcher";
import { SideNav, Sidebar } from "./sidebar";
import { UserMenu } from "./user-menu";
import { SubmitButton } from "./form";
import { Notice } from "./ui";

export function Shell({ actor, app, children }: { actor: Actor; app: Pick<AppSettings, "name" | "logo">; children: ReactNode }) {
  const items = menuItems({
    isSuperUser: actor.isSuperUser,
    role: actor.hotel?.role ?? null,
    permissions: actor.permissions,
  });
  const notice = actor.plan && !actor.isSuperUser ? planNotice(actor.plan, actor.hotel?.role === "owner" ? "owner" : "manager") : null;
  return (
    <div className="min-h-dvh max-md:pb-[calc(4.5rem+env(safe-area-inset-bottom))] md:grid md:grid-cols-[16rem_minmax(0,1fr)]">
      <Sidebar
        account={<UserMenu name={actor.name} role={actor.isSuperUser ? "App owner" : actor.hotel?.role === "owner" ? "Owner" : actor.hotel ? "Manager" : undefined} logOut={logOutAction} />}
        title={app.name}
        logo={app.logo}
        subtitle={actor.hotel?.name}
        items={items}
      >
        {actor.hotels.length > 1 && <HotelSwitcher hotels={actor.hotels} current={actor.hotel?.id} />}
        <SideNav items={items} />
      </Sidebar>
      <div className="min-w-0">
        <header className="sticky top-0 z-10 flex h-14 max-md:hidden items-center justify-between gap-3 border-b border-line bg-card/90 px-5 backdrop-blur md:px-8">
          <strong className="min-w-0 truncate text-base font-semibold text-foreground">{actor.hotel?.name ?? ""}</strong>
          <UserMenu name={actor.name} role={actor.isSuperUser ? "App owner" : actor.hotel?.role === "owner" ? "Owner" : actor.hotel ? "Manager" : undefined} logOut={logOutAction} />
        </header>
        {actor.hotel && actor.hotel.status === "active" && !actor.support && (
          <OfflineAccess who={{ userId: actor.userId, name: actor.name, hotelId: actor.hotel.id }} />
        )}
        {actor.support && actor.hotel && (
          <div role="status" className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b border-warn-300 bg-warn-50 px-5 py-3 text-sm text-warn-800">
            <span>
              Support access to <strong>{actor.hotel.name}</strong>. You act as its owner, and every
              change is logged under your name. Reason: {actor.support.reason}
            </span>
            <form action={endSupportAction}>
              <SubmitButton variant="secondary">End support access</SubmitButton>
            </form>
          </div>
        )}
        {notice && (
          <div className="px-5 pt-5">
            <Notice tone="warning" role="alert" className="mb-0">{notice}</Notice>
          </div>
        )}
        <main className="mx-auto w-full max-w-6xl px-5 pb-16 pt-6 md:px-8 md:pt-8">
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
