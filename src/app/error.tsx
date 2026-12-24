"use client";

export default function ErrorPage({ reset }: { reset: () => void }) {
  return (
    <main className="narrow">
      <h1>Something went wrong</h1>
      <p>Your last action may not have been saved. Check, then try again.</p>
      <button onClick={reset}>Try again</button>
    </main>
  );
}
