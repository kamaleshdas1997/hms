import { and, asc, eq, isNotNull, isNull } from "drizzle-orm";
import { peopleWithMfa } from "./mfa";
import { newPersonSchema, type NewPerson } from "@/shared/validation";
import { insertPerson, withNewAccount } from "./accounts";
import { recordAudit } from "./audit";
import { assertWritable, requirePermission, scopeOf, type Actor } from "./auth";
import { withDb } from "./db";
import { AppError } from "./errors";
import { assertStaffFits } from "./limits";
import { hotelMembers, users } from "./schema";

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
    db.select({ id: users.id, name: users.name, email: users.email, mustChangePassword: users.mustChangePassword, createdAt: hotelMembers.createdAt })
      .from(hotelMembers).innerJoin(users, eq(users.id, hotelMembers.userId))
      .where(and(eq(hotelMembers.hotelId, hotel.id), eq(hotelMembers.role, "manager"), isNull(hotelMembers.removedAt)))
      .orderBy(asc(users.name), asc(hotelMembers.userId)),
  );
  const twoStep = await peopleWithMfa(members.map((m) => m.id));
  return members.map((m) => ({
    id: m.id,
    name: m.name,
    email: m.email,
    addedAt: m.createdAt,
    waitingForFirstLogin: m.mustChangePassword,
    hasTwoStep: twoStep.has(m.id),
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
    const [known] = await db.select({ userId: hotelMembers.userId }).from(hotelMembers)
      .innerJoin(users, eq(users.id, hotelMembers.userId))
      .where(and(eq(hotelMembers.hotelId, hotel.id), eq(users.email, person.email))).limit(1);
    if (!known) return false;
    await assertStaffFits(db, hotel.id);
    const { rowCount } = await db.update(hotelMembers).set({ removedAt: null })
      .where(and(eq(hotelMembers.hotelId, hotel.id), eq(hotelMembers.userId, known.userId), eq(hotelMembers.role, "manager"), isNotNull(hotelMembers.removedAt)));
    if (rowCount !== 1) throw new AppError("This person already works in this hotel.");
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
        await db.insert(hotelMembers).values({ hotelId: hotel.id, userId, role: "manager" });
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
    const { rowCount } = await db.update(hotelMembers).set({ removedAt: new Date() })
      .where(and(eq(hotelMembers.hotelId, hotel.id), eq(hotelMembers.userId, userId), eq(hotelMembers.role, "manager"), isNull(hotelMembers.removedAt)));
    if (rowCount !== 1) throw new AppError("This manager is no longer in this hotel.");
    await recordAudit(db, {
      actorId: actor.userId,
      hotelId: hotel.id,
      action: "manager.removed",
      entityType: "user",
      entityId: userId,
    });
  });
}
