import type { ReactNode } from "react";
import { endSupportAction, logOutAction } from "@/app/actions";
import { planNotice } from "@/shared/access";
import { menuItems } from "@/shared/menu";
import { SUSPENDED_MESSAGE, type Actor } from "@/server/auth";
import { OfflineAccess } from "@/local/offline-access";
import { KeyRound, Lock } from "lucide-react";
import { Avatar, AvatarFallback } from "@/components/shadcn/avatar";
import { HotelSwitcher } from "./hotel-switcher";
import { AccountLink, SideNav, Sidebar } from "./sidebar";
import { LogoutButton } from "./logout-button";
import { SubmitButton } from "./form";
import { Notice } from "./ui";

export function Shell({ actor, children }: { actor: Actor; children: ReactNode }) {
  const items = menuItems({
    isSuperUser: actor.isSuperUser,
    role: actor.hotel?.role ?? null,
    permissions: actor.permissions,
  });
  const notice = actor.plan && !actor.isSuperUser ? planNotice(actor.plan, actor.hotel?.role === "owner" ? "owner" : "manager") : null;
  return (
    <div className="min-h-dvh max-md:pb-[calc(4.5rem+env(safe-area-inset-bottom))] md:grid md:grid-cols-[16rem_minmax(0,1fr)]">
      <Sidebar
        title={actor.isSuperUser && !actor.hotel ? "Hotel management" : (actor.hotel?.name ?? "Hotel management")}
        subtitle={actor.isSuperUser ? "App owner" : actor.hotel?.role === "owner" ? "Owner" : actor.hotel ? "Manager" : undefined}
        items={items}
      >
        {actor.hotels.length > 1 && <HotelSwitcher hotels={actor.hotels} current={actor.hotel?.id} />}
        <SideNav items={items} />
        <div className="mt-auto flex flex-col gap-1 border-t border-line pt-3">
          <div className="flex items-center gap-3 px-3 py-2">
            <Avatar className="size-9">
              <AvatarFallback className="bg-secondary text-xs font-semibold">
                {actor.name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]!.toUpperCase()).join("") || "?"}
              </AvatarFallback>
            </Avatar>
            <div className="min-w-0">
              <strong className="block truncate text-sm font-semibold leading-5">{actor.name}</strong>
              <span className="block truncate text-xs text-muted-foreground">Signed in</span>
            </div>
          </div>
          <AccountLink href="/change-password"><KeyRound className="size-4 flex-none" aria-hidden="true" />Change password</AccountLink>
          <AccountLink href="/account/security"><Lock className="size-4 flex-none" aria-hidden="true" />Two-step login</AccountLink>
          <LogoutButton action={logOutAction} />
        </div>
      </Sidebar>
      <div className="min-w-0">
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
