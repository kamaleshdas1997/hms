export const MAX_PHOTO_BYTES = 10 * 1024 * 1024;
export const MAX_PHOTOS_PER_GUEST = 2;

/** Shown to the guest before a photo is taken, under India's Digital Personal Data Protection Act. */
export const CONSENT_NOTICE =
  "We keep a photo of your ID only to meet the legal duty of recording who stays at the hotel. " +
  "It is stored encrypted, only staff the owner allows can see it, and it is erased after the period the hotel sets. " +
  "You may withdraw consent by asking the hotel.";

/** The kinds of picture an ID photo may be. */
export const PHOTO_TYPES = ["image/jpeg", "image/png", "image/webp"] as const;
/** The longest side, in pixels, of a stored ID photo. Sharp enough to read the small print when zoomed in. */
export const PHOTO_SIDE = 2400;
/** The quality (0 to 100) of the stored WebP. */
export const PHOTO_QUALITY = 90;

/**
 * Which of the files a person picked to keep. Only pictures count (the others are named so the person can be told), and
 * only as many as there is room for: a guest has at most 2 ID photos. The first ones are kept, in the order picked.
 */
export function choosePhotos(files: { name: string; type: string }[], room: number): { keep: number[]; notPictures: string[]; leftOut: number } {
  const keep: number[] = [];
  const notPictures: string[] = [];
  let leftOut = 0;
  files.forEach((file, index) => {
    if (!(PHOTO_TYPES as readonly string[]).includes(file.type)) notPictures.push(file.name || "a file");
    else if (keep.length < Math.max(0, room)) keep.push(index);
    else leftOut++;
  });
  return { keep, notPictures, leftOut };
}

/** What to tell the person after they picked files, or null when all went in. */
export function photoPickMessage({ notPictures, leftOut }: { notPictures: string[]; leftOut: number }): string | null {
  const parts: string[] = [];
  if (notPictures.length) parts.push(`${notPictures.join(", ")} ${notPictures.length === 1 ? "is" : "are"} not a picture (use JPEG, PNG or WebP).`);
  if (leftOut) parts.push(`A guest has at most ${MAX_PHOTOS_PER_GUEST} ID photos, so ${leftOut} ${leftOut === 1 ? "file was" : "files were"} left out.`);
  return parts.length ? parts.join(" ") : null;
}

/** A size for people: 340 KB, or 1.2 MB. */
export function sizeText(bytes: number): string {
  return bytes >= 1024 * 1024 ? `${(bytes / (1024 * 1024)).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

/**
 * A hotel set to Google Drive whose owner has not connected it yet cannot save ID photos or signatures: the booking screen switches
 * them off and points to Hotel details, and the server refuses them (src/server/photo-store.ts).
 */
export const photosOff = (storage: { provider: string; connected: boolean } | null | undefined): boolean =>
  storage?.provider === "google_drive" && !storage.connected;
