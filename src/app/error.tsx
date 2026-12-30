"use client";

import { AuthPage, Button } from "@/components/ui";

/**
 * What a person sees when a page or an action fails in a way nobody planned for. The cause is not sent to the browser. The
 * most common one is the database answering slowly or dropping the connection, so the words say that, and the reference lets
 * the app owner find the exact error in the server's log.
 */
export default function ErrorPage({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <AuthPage>
      <h1>Something went wrong</h1>
      <p>
        The server may have been slow to answer, or the connection dropped for a moment. Nothing you typed is lost on this page.
        If you were saving something, look whether it went through before you try again.
      </p>
      <div className="flex flex-wrap gap-2">
        <Button onClick={reset}>Try again</Button>
        <Button variant="secondary" onClick={() => window.location.reload()}>Reload the page</Button>
      </div>
      {error.digest && <p className="mt-4 text-xs text-muted-foreground">Reference for the app owner: {error.digest}</p>}
    </AuthPage>
  );
}
