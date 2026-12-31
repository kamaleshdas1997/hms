"use client";

import { useEffect, useMemo, useState } from "react";
import { Eye, EyeOff, ImagePlus, X } from "lucide-react";
import { shrinkPhoto } from "@/local/id-photo";
import { ID_TYPES, maskedId, type IdTypeOrNone } from "@/shared/guest-id";
import { CONSENT_NOTICE, MAX_PHOTOS_PER_GUEST, choosePhotos, photoPickMessage, sizeText } from "@/shared/id-photos";
import { Input } from "@/components/shadcn/input";
import type { FieldErrors } from "@/shared/booking-validation";
import { FieldError, invalid } from "./field-error";
import { Button, Labeled, LinkButton, Notice, Switch } from "@/components/ui";

/** What the booking form keeps of one guest's ID while it is being filled in. */
export interface IdFields {
  idType: IdTypeOrNone;
  idTypeOther: string;
  /** Typed now. Empty when the guest's number is already saved: it is replaced only when something is typed. */
  idNumber: string;
  /** Photos chosen in this form, already shrunk, waiting to be saved with the guest. */
  photos: Uint8Array[];
}

/** Pictures only: by type, and by extension for the pickers that ignore the type. A file picker always lets a person open folders to find them. */
const PHOTO_ACCEPT = "image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp";

/**
 * Shown instead of the photo and signature pickers while the hotel's Google Drive is not connected. The owner connects it in
 * Hotel details (opened in a new tab, so the booking being filled in is kept). Anyone else is told to ask the owner.
 */
export function PhotosOffNotice({ canOpenSettings, what }: { canOpenSettings: boolean; what: string }) {
  return (
    <Notice tone="warning" role="status">
      <strong className="block">{what} are switched off</strong>
      This hotel keeps them in Google Drive, and Google Drive is not connected yet. The booking can still be saved.
      {canOpenSettings ? (
        <span className="mt-3 block">
          <LinkButton href="/hotel/settings#photo-storage" target="_blank" rel="noopener" variant="secondary">Set up Google Drive</LinkButton>
        </span>
      ) : (
        <span className="mt-2 block">Ask the hotel owner to connect it in Hotel details, under ID photo storage.</span>
      )}
    </Notice>
  );
}

/** WebP files start with RIFF and JPEG files with FF D8: enough to show a preview of what the shrinking made. */
const mimeOf = (bytes: Uint8Array) => (bytes[0] === 0xff && bytes[1] === 0xd8 ? "image/jpeg" : "image/webp");

/**
 * The ID part of a guest in the booking form: the type, the number, and up to 2 photos picked together, each with a preview,
 * its saved size and a Remove button. A number that is already saved is shown masked, and shown in full only to people who may
 * view IDs (every look is logged).
 */
export function GuestIdSection({
  index, row, change, label, savedPhotos, erasedPhotos, savedLast4, guestId, canReveal, passportInForm, photosOff, canOpenSettings, fieldKey, errors,
}: {
  index: number;
  row: IdFields;
  change: (patch: Partial<IdFields> & { idTouched?: boolean }) => void;
  label: (what: string) => string;
  savedPhotos: number;
  erasedPhotos: number;
  savedLast4: string;
  guestId?: string;
  canReveal: boolean;
  /** A foreign guest's passport number is asked with the Form C details, so it is not asked twice. */
  passportInForm: boolean;
  /** The hotel's Google Drive is not connected yet: photos cannot be saved, so they are switched off. */
  photosOff: boolean;
  /** This person may open Hotel details, where the owner connects Drive. */
  canOpenSettings: boolean;
  /** The guest's key in the form, and what is wrong in the form by field (see src/shared/booking-validation.ts). */
  fieldKey: string;
  errors: FieldErrors;
}) {
  const [note, setNote] = useState<{ tone: "warning" | "error"; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [shown, setShown] = useState<string | null>(null);
  const room = Math.max(0, MAX_PHOTOS_PER_GUEST - savedPhotos);
  const taken = savedPhotos + row.photos.length;

  const previews = useMemo(() => row.photos.map((bytes) => ({ url: URL.createObjectURL(new Blob([bytes as BlobPart], { type: mimeOf(bytes) })), size: bytes.length })), [row.photos]);
  useEffect(() => () => previews.forEach((p) => URL.revokeObjectURL(p.url)), [previews]);

  async function pick(files: File[]) {
    setNote(null);
    const choice = choosePhotos(files, room - row.photos.length);
    const added: Uint8Array[] = [];
    const unreadable: string[] = [];
    setBusy(true);
    for (const i of choice.keep) {
      try { added.push(await shrinkPhoto(files[i]!)); } catch { unreadable.push(files[i]!.name); }
    }
    setBusy(false);
    if (added.length) change({ photos: [...row.photos, ...added], idTouched: true });
    const message = [photoPickMessage(choice), unreadable.length ? `${unreadable.join(", ")} could not be read as a photo.` : ""].filter(Boolean).join(" ");
    if (message) setNote({ tone: unreadable.length ? "error" : "warning", text: message });
  }

  async function reveal() {
    if (shown !== null) return setShown(null);
    try {
      const reply = await fetch(`/api/guests/id-number/${guestId}`, { cache: "no-store" });
      const body = (await reply.json().catch(() => ({}))) as { number?: string; error?: string };
      if (!reply.ok || !body.number) return setNote({ tone: "error", text: body.error ?? "The number could not be shown." });
      setShown(body.number);
    } catch {
      setNote({ tone: "error", text: "The number needs the internet to be shown." });
    }
  }

  return (
    <fieldset className="plain" aria-label={label("ID")}>
      <legend>{label("ID")}</legend>
      <Labeled as="div">
        <label>
          <span>{label("ID type")}</span>
          <select value={row.idType} {...invalid(`${fieldKey}.idType`, errors)} onChange={(e) => change({ idType: e.target.value as IdTypeOrNone, idTouched: true })}>
            <option value="">Choose the type of ID</option>
            {ID_TYPES.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
          </select>
        </label>
        <FieldError name={`${fieldKey}.idType`} errors={errors} />
      </Labeled>
      {row.idType === "other" && (
        <Labeled as="div"><label><span>{label("Name of the ID")}</span><input value={row.idTypeOther} maxLength={40} placeholder="Voter ID" {...invalid(`${fieldKey}.idTypeOther`, errors)} onChange={(e) => change({ idTypeOther: e.target.value, idTouched: true })} /></label><FieldError name={`${fieldKey}.idTypeOther`} errors={errors} /></Labeled>
      )}
      {passportInForm && row.idType === "passport" ? (
        <p className="text-sm text-muted-foreground">The passport number below is used as the ID number.</p>
      ) : (
        <Labeled as="div">
          <label>
            <span>{label("ID number")}</span>
            <input
              value={row.idNumber} autoComplete="off" maxLength={40}
              placeholder={savedLast4 ? `Saved ${maskedId(savedLast4)}. Type to replace it.` : row.idType === "aadhaar" ? "12 digits" : ""}
              {...invalid(`${fieldKey}.idNumber`, errors)}
              onChange={(e) => change({ idNumber: e.target.value, idTouched: true })}
            />
          </label>
          <FieldError name={`${fieldKey}.idNumber`} errors={errors} />
          {savedLast4 && canReveal && guestId && (
            <small className="mt-1 flex flex-wrap items-center gap-2">
              <Button variant="ghost" type="button" onClick={() => void reveal()}>
                {shown === null ? <Eye className="size-4" aria-hidden="true" /> : <EyeOff className="size-4" aria-hidden="true" />}
                {shown === null ? "Show the saved number" : "Hide it"}
              </Button>
              {shown !== null && <code>{shown}</code>}
            </small>
          )}
        </Labeled>
      )}

      <Labeled as="div" data-field={errors[`${fieldKey}.photos`] ? `${fieldKey}.photos` : undefined} tabIndex={errors[`${fieldKey}.photos`] ? -1 : undefined}>
        <p>ID photos: {taken} of {MAX_PHOTOS_PER_GUEST}. Photos are never shown in lists.</p>
        <FieldError name={`${fieldKey}.photos`} errors={errors} />
        {erasedPhotos > 0 && <Notice>ID photos of this guest were deleted after the retention period.</Notice>}
        {previews.length > 0 && (
          <ul aria-label={label("ID photos chosen")} className="m-0 mb-3 flex list-none flex-wrap gap-3 p-0">
            {previews.map((p, n) => (
              <li key={p.url} className="w-36 overflow-hidden rounded-lg border border-line bg-card">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={p.url} alt={`ID photo ${n + 1} of ${label("guest").toLowerCase()}`} className="h-24 w-full object-cover" />
                <div className="flex items-center justify-between gap-1 px-2 py-1.5 text-xs">
                  <span>{sizeText(p.size)}</span>
                  <button
                    type="button" aria-label={`Remove ID photo ${n + 1} of ${label("guest").toLowerCase()}`}
                    className="grid size-7 cursor-pointer place-items-center rounded-md border-0 bg-transparent hover:bg-secondary"
                    onClick={() => change({ photos: row.photos.filter((_, k) => k !== n), idTouched: true })}
                  >
                    <X className="size-4" aria-hidden="true" />
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
        {photosOff && <PhotosOffNotice canOpenSettings={canOpenSettings} what="ID photos" />}
        {!photosOff && taken < MAX_PHOTOS_PER_GUEST && (
          <>
            <Notice>{CONSENT_NOTICE}</Notice>
            <label>
              <span className="mb-1 flex items-center gap-2 text-sm font-semibold"><ImagePlus className="size-4" aria-hidden="true" />{index === 0 ? "ID photos" : `Guest ${index + 1} ID photos`} (take them with the camera or choose files, up to {room})</span>
              <Input
                type="file" multiple accept={PHOTO_ACCEPT} required={false} disabled={busy} className="cursor-pointer file:mr-3 file:cursor-pointer"
                onChange={(e) => { const files = Array.from(e.target.files ?? []); e.target.value = ""; if (files.length) void pick(files); }}
              />
            </label>
            {busy && <p role="status" className="text-sm text-muted-foreground">Making the photos smaller…</p>}
          </>
        )}
        {note && <Notice tone={note.tone} role="alert">{note.text}</Notice>}
      </Labeled>
    </fieldset>
  );
}
