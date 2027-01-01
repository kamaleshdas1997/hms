"use client";

import Link from "next/link";
import { useRef, useState } from "react";
import { Download, KeyRound, Lock, LogOut, Share, SquarePlus } from "lucide-react";
import { Avatar, AvatarFallback } from "@/components/shadcn/avatar";
import { Button } from "@/components/shadcn/button";
import {
  Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle,
} from "@/components/shadcn/dialog";
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger,
} from "@/components/shadcn/dropdown-menu";
import { useInstall } from "@/components/use-install";
import { listUsers, lock, unlocked } from "@/local/vault";

const initials = (name: string) => name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]!.toUpperCase()).join("") || "?";

/**
 * The person's avatar with their account: change password, two-step login, installing the app and log out. Logging out
 * first warns about changes that have not reached the server, and locks the device's data.
 */
export function UserMenu({ name, role, logOut }: { name: string; role?: string; logOut: () => Promise<void> }) {
  const form = useRef<HTMLFormElement>(null);
  const install = useInstall();
  const [showSteps, setShowSteps] = useState(false);

  async function requestLogOut() {
    // Decide before the server action runs. The check reads the device's own records.
    const open = unlocked();
    const users = await listUsers().catch(() => []);
    const waiting = Math.max(open ? await open.db.outbox.count() : 0, ...users.map((u) => u.pending), 0);
    if (waiting > 0 && !confirm(`${waiting} ${waiting === 1 ? "change has" : "changes have"} not synced yet. They stay safely on this device and are sent the next time you log in here with the internet on. Log out anyway?`)) return;
    lock();
    form.current?.requestSubmit();
  }

  return (
    <>
      <form ref={form} action={logOut} hidden />
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="icon" // The name holds the initials the button shows: a name must contain the text that can be seen (WCAG 2.5.3).
            aria-label={`Account menu ${initials(name)}`} className="rounded-full">
            <Avatar className="size-8">
              <AvatarFallback className="bg-primary text-xs font-semibold text-primary-foreground">{initials(name)}</AvatarFallback>
            </Avatar>
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent className="w-56" align="end">
          <DropdownMenuGroup>
            <DropdownMenuLabel className="font-normal">
              <strong className="block truncate text-sm font-medium">{name}</strong>
              {role && <span className="block truncate text-xs capitalize text-muted-foreground">{role}</span>}
            </DropdownMenuLabel>
          </DropdownMenuGroup>
          <DropdownMenuSeparator />
          <DropdownMenuGroup>
            {/* The page's own link style (colour, underline) must not reach menu items. */}
            <DropdownMenuItem asChild>
              <Link href="/change-password" className="text-inherit no-underline"><KeyRound aria-hidden="true" />Change password</Link>
            </DropdownMenuItem>
            <DropdownMenuItem asChild>
              <Link href="/account/security" className="text-inherit no-underline"><Lock aria-hidden="true" />Two-step login</Link>
            </DropdownMenuItem>
            {install.kind !== "none" && (
              <DropdownMenuItem onSelect={() => (install.kind === "prompt" ? void install.install() : setShowSteps(true))}>
                <Download aria-hidden="true" />Install app
              </DropdownMenuItem>
            )}
          </DropdownMenuGroup>
          <DropdownMenuSeparator />
          <DropdownMenuItem variant="destructive" onSelect={() => void requestLogOut()}>
            <LogOut aria-hidden="true" />Log out
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>

      <Dialog open={showSteps} onOpenChange={setShowSteps}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>Install on this device</DialogTitle>
            <DialogDescription>
              {install.kind === "ios" ? "Safari adds the app to your Home Screen in two steps." : "Your browser has its own install entry. It only appears on the secure (https) site."}
            </DialogDescription>
          </DialogHeader>
          {install.kind === "ios" ? (
            <ol className="grid gap-3 text-sm">
              <li className="flex items-center gap-3"><Share aria-hidden="true" className="size-5 shrink-0 text-primary" />Tap the Share button in Safari.</li>
              <li className="flex items-center gap-3"><SquarePlus aria-hidden="true" className="size-5 shrink-0 text-primary" />Choose &ldquo;Add to Home Screen&rdquo;, then Add.</li>
            </ol>
          ) : (
            <ol className="grid list-decimal gap-2 pl-5 text-sm">
              <li>Open the browser menu (the three dots, or the install icon in the address bar).</li>
              <li>Choose &ldquo;Install app&rdquo; or &ldquo;Add to Home screen&rdquo;.</li>
            </ol>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}
