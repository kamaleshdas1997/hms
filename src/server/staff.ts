import { peopleWithMfa } from "./mfa";
import { newPersonSchema, type NewPerson } from "@/shared/validation";
import { insertPerson, withNewAccount } from "./accounts";
import { recordAudit } from "./audit";
import { assertWritable, requirePermission, scopeOf, type Actor } from "./auth";
import { withDb } from "./db";
import { AppError } from "./errors";
import { assertStaffFits } from "./limits";

export interface Manager {
  id: string;
  name: string;
  email: string;
  addedAt: Date;
  waitingForFirstLogin: boolean;
  hasTwoStep: boolean;
}

export async function listManagers(actor: Actor): Promise<Manager[]> {
  const hotel = requirePermission(actor, "staff.manage");
  const members = await withDb(scopeOf(actor), (db) =>
    db.hotelMember.findMany({
      where: { hotelId: hotel.id, role: "manager", removedAt: null },
      include: { user: true },
      orderBy: [{ user: { name: "asc" } }, { userId: "asc" }],
    }),
  );
  const twoStep = await peopleWithMfa(members.map((m) => m.userId));
  return members.map(({ user, createdAt }) => ({
    id: user.id,
    name: user.name,
    email: user.email,
    addedAt: createdAt,
    waitingForFirstLogin: user.mustChangePassword,
    hasTwoStep: twoStep.has(user.id),
  }));
}

export interface AddedManager {
  email: string;
  /** Shown once. Null when a removed manager was brought back with their old password. */
  temporaryPassword: string | null;
}

export async function addManager(actor: Actor, input: NewPerson): Promise<AddedManager> {
  assertWritable(actor);
  const hotel = requirePermission(actor, "staff.manage");
  const parsed = newPersonSchema.safeParse(input);
  if (!parsed.success) throw new AppError(parsed.error.issues[0]!.message);
  const person = parsed.data;

  const restored = await withDb(scopeOf(actor), async (db) => {
    const known = await db.hotelMember.findFirst({
      where: { hotelId: hotel.id, user: { email: person.email } },
    });
    if (!known) return false;
    await assertStaffFits(db, hotel.id);
    const { count } = await db.hotelMember.updateMany({
      where: { hotelId: hotel.id, userId: known.userId, role: "manager", removedAt: { not: null } },
      data: { removedAt: null },
    });
    if (count !== 1) throw new AppError("This person already works in this hotel.");
    await recordAudit(db, {
      actorId: actor.userId,
      hotelId: hotel.id,
      action: "manager.restored",
      entityType: "user",
      entityId: known.userId,
    });
    return true;
  });
  if (restored) return { email: person.email, temporaryPassword: null };

  // Refused before any account is made; checked again inside the transaction that adds the person.
  await withDb(scopeOf(actor), (db) => assertStaffFits(db, hotel.id));

  // Linking a stranger's account, or resetting its password, would let one hotel
  // take over a login that belongs to another. So an email in use is refused.
  return withNewAccount(
    person.email,
    "This email is already in use. Ask the person for a different one.",
    ({ userId, temporaryPassword }) =>
      withDb(scopeOf(actor), async (db) => {
        await assertStaffFits(db, hotel.id);
        await insertPerson(db, userId, person);
        await db.hotelMember.createMany({ data: { hotelId: hotel.id, userId, role: "manager" } });
        await recordAudit(db, {
          actorId: actor.userId,
          hotelId: hotel.id,
          action: "manager.added",
          entityType: "user",
          entityId: userId,
          after: { name: person.name, email: person.email },
        });
        return { email: person.email, temporaryPassword };
      }),
  );
}

/** Access ends at the manager's next action. Their past work stays in the records. */
export async function removeManager(actor: Actor, userId: string): Promise<void> {
  assertWritable(actor);
  const hotel = requirePermission(actor, "staff.manage");
  if (userId === actor.userId) throw new AppError("You cannot remove yourself.");
  await withDb(scopeOf(actor), async (db) => {
    const { count } = await db.hotelMember.updateMany({
      where: { hotelId: hotel.id, userId, role: "manager", removedAt: null },
      data: { removedAt: new Date() },
    });
    if (count !== 1) throw new AppError("This manager is no longer in this hotel.");
    await recordAudit(db, {
      actorId: actor.userId,
      hotelId: hotel.id,
      action: "manager.removed",
      entityType: "user",
      entityId: userId,
    });
  });
}
