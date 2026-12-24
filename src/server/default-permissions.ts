import { PERMISSIONS, isManagerPermission, type HotelRole, type Permission } from "@/shared/permissions";
import { recordAudit } from "./audit";
import { assertSuperUser, type Actor } from "./auth";
import { withDb, type Db } from "./db";
import { AppError } from "./errors";

/** What every owner must keep, or the owner could not run the hotel. */
export const OWNER_MUST_KEEP: readonly Permission[] = ["staff.manage", "report.view"];

export type Defaults = Record<HotelRole, Permission[]>;

async function readDefaults(db: Db): Promise<Defaults> {
  const rows = await db.defaultRolePermission.findMany({ orderBy: { permissionCode: "asc" } });
  const result: Defaults = { owner: [], manager: [] };
  for (const row of rows) result[row.role].push(row.permissionCode as Permission);
  return result;
}

export async function getDefaults(actor: Actor): Promise<Defaults> {
  assertSuperUser(actor);
  return withDb({ userId: actor.userId }, readDefaults);
}

/**
 * Replaces the set a new hotel starts with for one role. Hotels that exist keep their own
 * permissions: only new hotels, and an owner's "Reset to default", read this.
 */
export async function setDefaults(actor: Actor, role: HotelRole, wanted: string[]): Promise<void> {
  assertSuperUser(actor);
  const known = new Set<string>(PERMISSIONS.map((p) => p.code));
  if (!wanted.every((code) => known.has(code))) throw new AppError("Choose from the permissions in the list.");
  if (role === "manager" && !wanted.every(isManagerPermission)) {
    throw new AppError("A manager cannot be given that permission.");
  }
  if (role === "owner") {
    const missing = OWNER_MUST_KEEP.filter((code) => !wanted.includes(code));
    if (missing.length) {
      throw new AppError(
        "Owners must keep the permissions to add or remove managers and to see reports, or they could not run their hotel.",
      );
    }
  }
  const permissions = [...new Set(wanted)].sort() as Permission[];

  await withDb({ userId: actor.userId }, async (db) => {
    // One change at a time, so the log's before and after values are right.
    await db.$executeRaw`select pg_advisory_xact_lock(hashtextextended('default-permissions', 0))`;
    const before = (await readDefaults(db))[role];
    await db.defaultRolePermission.deleteMany({ where: { role } });
    await db.defaultRolePermission.createMany({
      data: permissions.map((permissionCode) => ({ role, permissionCode })),
    });
    if (before.join() === permissions.join()) return;
    await recordAudit(db, {
      actorId: actor.userId,
      action: "defaults.changed",
      entityType: "role_defaults",
      entityId: role,
      before: { permissions: before },
      after: { permissions },
    });
  });
}
