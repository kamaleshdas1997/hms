"use client";

import { useActionState } from "react";
import { setStorageAction } from "@/app/actions";
import { FormError, SubmitButton } from "@/components/form";
import { Card, Chip, Notice } from "@/components/ui";
import { useSavedToast } from "@/components/use-saved-toast";
import type { StorageView } from "@/server/hotel-storage";

export interface StorageRow { hotelId: string; name: string; storage: StorageView }

function Row({ row }: { row: StorageRow }) {
  const [state, action] = useActionState(setStorageAction, {});
  useSavedToast(state.done);
  const { storage } = row;
  return (
    <form action={action} className="grid items-center gap-3 border-t border-line py-3 first:border-t-0 md:grid-cols-[1fr_auto_auto_auto]">
      <input type="hidden" name="hotelId" value={row.hotelId} />
      <strong className="min-w-0 truncate">{row.name}</strong>
      <select name="provider" defaultValue={storage.provider} aria-label={`Storage of ${row.name}`}>
        <option value="supabase">The app&rsquo;s own storage</option>
        <option value="google_drive" disabled={!storage.googleReady && storage.provider !== "google_drive"}>Google Drive</option>
      </select>
      <span className="text-sm">
        {storage.provider === "google_drive"
          ? storage.connected
            ? <Chip tone="good">Connected: {storage.googleEmail}</Chip>
            : <Chip tone="warning">Waiting for the owner to connect</Chip>
          : <Chip tone="neutral">Private storage</Chip>}
      </span>
      <SubmitButton variant="secondary">Save</SubmitButton>
      {state.error && <div className="md:col-span-4"><FormError message={state.error} /></div>}
    </form>
  );
}

export function StorageSetting({ rows, googleReady }: { rows: StorageRow[]; googleReady: boolean }) {
  return (
    <Card as="section" aria-label="Where ID photos are kept">
      <h2>Where ID photos are kept</h2>
      <p className="text-sm text-muted-foreground">
        Photos and signatures are always encrypted before they are stored. A hotel set to Google Drive keeps them in its owner&rsquo;s own Drive,
        once the owner has connected it in Hotel details. Until then, the booking screen switches ID photos and signatures off for that hotel. Files already stored stay where they are.
      </p>
      {!googleReady && <Notice tone="warning" role="alert">One-time setup for the app: Google Drive cannot be chosen until this app is registered with Google. Hotel owners will still sign in with their own Google account. Add GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET and GOOGLE_REDIRECT_URI to the server settings (see .env.example).</Notice>}
      {rows.map((row) => <Row key={row.hotelId} row={row} />)}
    </Card>
  );
}
