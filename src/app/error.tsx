"use client";

import { AuthPage, Button } from "@/components/ui";

export default function ErrorPage({ reset }: { reset: () => void }) {
  return (
    <AuthPage>
      <h1>Something went wrong</h1>
      <p>Your last action may not have been saved. Check, then try again.</p>
      <Button onClick={reset}>Try again</Button>
    </AuthPage>
  );
}
