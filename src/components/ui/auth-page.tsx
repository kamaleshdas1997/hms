import type { ReactNode } from "react";

/** The page around a form that is not inside the menu: log in, choose a password, something went wrong. */
export function AuthPage({ children }: { children: ReactNode }) {
  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-md flex-col justify-center px-5 py-12">
      <div className="mb-8 flex items-center gap-2.5">
        <span aria-hidden="true" className="grid size-9 place-items-center rounded-lg bg-primary text-base font-bold text-primary-foreground">
          H
        </span>
        <span className="text-sm font-semibold text-muted-foreground">Hotel management</span>
      </div>
      {children}
    </main>
  );
}
