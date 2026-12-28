import type { ReactNode } from "react";
import { AuthPage } from "@/components/ui";

// The one look for the states every screen has, so lists and pages do not each invent
// their own. Forms use Field, SubmitButton and FormError in ./form.tsx.

export function Empty({ children }: { children: ReactNode }) {
  return <p className="text-muted-foreground">{children}</p>;
}

export function Loading({ children = "Loading…" }: { children?: ReactNode }) {
  return (
    <AuthPage>
      <p role="status">{children}</p>
    </AuthPage>
  );
}
