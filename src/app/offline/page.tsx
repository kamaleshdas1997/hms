import type { Metadata } from "next";
import { RetryButton } from "./retry-button";
import { AuthPage } from "@/components/ui";

export const metadata: Metadata = { title: "Offline" };

/**
 * The service worker shows this page when the server cannot be reached. It holds no
 * personal data, so it is safe to keep on every device.
 */
export default function OfflinePage() {
  return (
    <AuthPage>
      <h1>You are offline</h1>
      <p>This page needs the internet. Check the connection, then try again.</p>
      <RetryButton />
    </AuthPage>
  );
}
