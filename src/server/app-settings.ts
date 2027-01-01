import { eq } from "drizzle-orm";
import { recordAudit } from "./audit";
import { assertSuperUser, type Actor } from "./auth";
import { withDb } from "./db";
import { AppError } from "./errors";
import { appSettings } from "./schema";
import { appSettingsSchema, DEFAULT_APP_NAME, logoTypeOf, MAX_LOGO_BYTES, type AppSettings } from "@/shared/app-settings";

/** The app's own details. Everyone who is signed in may read them: the name is at the top of the menu. */
export async function getAppSettings(actor: Pick<Actor, "userId"> & { hotel?: { id: string } | null }): Promise<AppSettings> {
  const [row] = await withDb({ userId: actor.userId, hotelId: actor.hotel?.id }, (db) => db.select().from(appSettings).where(eq(appSettings.id, true)).limit(1), { retry: true });
  return { name: row?.name ?? DEFAULT_APP_NAME, email: row?.email ?? null, gstin: row?.gstin ?? null, address: row?.address ?? null, phone: row?.phone ?? null, logo: row?.logo ?? null };
}

/** `logo`: a new picture to keep, "remove" to take it away, or nothing to leave it as it is. */
export async function updateAppSettings(actor: Actor, input: unknown, logo?: { bytes: Uint8Array } | "remove"): Promise<void> {
  assertSuperUser(actor);
  const parsed = appSettingsSchema.safeParse(input);
  if (!parsed.success) throw new AppError(parsed.error.issues[0]?.message ?? "Check the details.");
  let logoValue: string | null | undefined;
  if (logo === "remove") logoValue = null;
  else if (logo) {
    if (logo.bytes.length > MAX_LOGO_BYTES) throw new AppError(`The logo is too big. Use a picture under ${Math.round(MAX_LOGO_BYTES / 1000)} KB.`);
    const type = logoTypeOf(logo.bytes);
    if (!type) throw new AppError("The logo must be a PNG, JPEG or WebP picture.");
    logoValue = `data:${type};base64,${Buffer.from(logo.bytes).toString("base64")}`;
  }
  const v = parsed.data;
  await withDb({ userId: actor.userId }, async (db) => {
    const done = await db.update(appSettings)
      .set({ name: v.name, email: v.email ?? null, gstin: v.gstin ?? null, address: v.address ?? null, phone: v.phone ?? null, ...(logoValue === undefined ? {} : { logo: logoValue }), updatedBy: actor.userId, updatedAt: new Date() })
      .where(eq(appSettings.id, true));
    if (done.rowCount !== 1) throw new AppError("The app details could not be saved.");
    await recordAudit(db, { actorId: actor.userId, action: "app_settings.update", entityType: "app_settings", after: { name: v.name, gstin: v.gstin ?? null, logo: logoValue === undefined ? "unchanged" : logoValue ? "changed" : "removed" } });
  });
}
