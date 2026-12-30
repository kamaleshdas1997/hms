"use client";

import { useActionState } from "react";
import { disconnectDriveAction } from "@/app/actions";
import { FormError, SubmitButton } from "@/components/form";
import { buttonClass, Card, Chip, Notice } from "@/components/ui";
import { useSavedToast } from "@/components/use-saved-toast";
import type { ConnectionHealth, StorageView } from "@/server/hotel-storage";

const RESULTS: Record<string, { tone: "info" | "warning" | "error"; text: string }> = {
  connected: { tone: "info", text: "Google Drive is connected. New ID photos and signatures go to your Drive." },
  cancelled: { tone: "warning", text: "Nothing was connected: the sign-in was cancelled." },
  unavailable: { tone: "error", text: "Google sign-in is not set up on the server yet. Ask the app owner." },
};

/** The owner's side of Google Drive: connect, see which account is linked, disconnect. Shown only when the app owner chose Drive. */
export function DriveCard({ storage, health, result, why, canConnect }: { storage: StorageView; health: ConnectionHealth | null; result?: string; why?: string; canConnect: boolean }) {
  const [state, action] = useActionState(disconnectDriveAction, {});
  useSavedToast(state.done);
  const note = result === "failed" ? { tone: "error" as const, text: why || "Google Drive could not be connected." } : result ? RESULTS[result] : undefined;
  return (
    <Card as="section" id="photo-storage" aria-label="ID photo storage" className="scroll-mt-20">
      <h2>ID photo storage</h2>
      <p className="text-sm text-muted-foreground">
        ID photos and signatures are encrypted before they are stored. Your hotel keeps them in your own Google Drive, in a folder the app makes.
        The app can only see the files it made itself, never the rest of your Drive.
      </p>
      {note && <Notice tone={note.tone} role="status">{note.text}</Notice>}
      {storage.connected ? (
        <>
          <p className="flex flex-wrap items-center gap-2">
            <Chip tone={health === "ok" ? "good" : "warning"}>
              {health === "ok" ? "Working" : health === "unreachable" ? "Google did not answer" : "Needs to be connected again"}
            </Chip>
            <span className="text-sm">Account: <strong>{storage.googleEmail}</strong></span>
          </p>
          {health === "reconnect" && <Notice tone="warning" role="alert">Saving ID photos is waiting. {canConnect ? "Connect Google Drive again with the same account to continue; nothing is lost." : "Ask the hotel owner to connect Google Drive again."}</Notice>}
          {canConnect && <div className="flex flex-wrap gap-3">
            <a href="/api/google-drive/connect" className={buttonClass("secondary")}>Connect again</a>
            <form action={action}>
              <FormError message={state.error} />
              <SubmitButton variant="danger">Disconnect</SubmitButton>
            </form>
          </div>}
          {canConnect && <p className="mt-3 text-xs text-muted-foreground">Disconnecting keeps the files in your Drive, but the app cannot open them until you connect the same account again.</p>}
        </>
      ) : (
        <>
          <Notice tone="warning">Not connected yet. Until Google Drive is connected, ID photos and signatures are switched off in the booking screen.</Notice>
          {canConnect ? <a href="/api/google-drive/connect" className={buttonClass("primary")}>Connect Google Drive</a> : <p className="text-sm">Only the hotel owner can connect it. Ask them to open Hotel details.</p>}
        </>
      )}
    </Card>
  );
}
