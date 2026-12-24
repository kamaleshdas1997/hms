import type { ReactNode } from "react";

// The one look for the states every screen has, so lists and pages do not each invent
// their own. Forms use Field, SubmitButton and FormError in ./form.tsx.

export function Empty({ children }: { children: ReactNode }) {
  return <p className="empty">{children}</p>;
}

export function Loading({ children = "Loading…" }: { children?: ReactNode }) {
  return (
    <main className="narrow" role="status">
      {children}
    </main>
  );
}
