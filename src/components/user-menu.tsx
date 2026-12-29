"use client";

import Link from "next/link";
import { useRef } from "react";
import { KeyRound, Lock, LogOut } from "lucide-react";
import { Avatar, AvatarFallback } from "@/components/shadcn/avatar";
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger,
} from "@/components/shadcn/dropdown-menu";
import { listUsers, lock, unlocked } from "@/local/vault";

const initials = (name: string) => name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]!.toUpperCase()).join("") || "?";

/**
 * The person's avatar with their account: change password, two-step login and log out. Logging out first warns about
 * changes that have not reached the server, and locks the device's data.
 */
export function UserMenu({ name, role, logOut }: { name: string; role?: string; logOut: () => Promise<void> }) {
  const form = useRef<HTMLFormElement>(null);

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
        <DropdownMenuTrigger
          aria-label="Account menu"
          className="flex cursor-pointer items-center gap-2 rounded-full border-0 bg-transparent p-0.5 outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
        >
          <Avatar className="size-9">
            <AvatarFallback className="bg-primary text-xs font-semibold text-primary-foreground">{initials(name)}</AvatarFallback>
          </Avatar>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-56">
          <DropdownMenuLabel className="font-normal">
            <strong className="block truncate text-sm font-semibold">{name}</strong>
            {role && <span className="text-xs text-muted-foreground">{role}</span>}
          </DropdownMenuLabel>
          <DropdownMenuSeparator />
          <DropdownMenuItem asChild>
            <Link href="/change-password"><KeyRound aria-hidden="true" />Change password</Link>
          </DropdownMenuItem>
          <DropdownMenuItem asChild>
            <Link href="/account/security"><Lock aria-hidden="true" />Two-step login</Link>
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={() => void requestLogOut()}>
            <LogOut aria-hidden="true" />Log out
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </>
  );
}
