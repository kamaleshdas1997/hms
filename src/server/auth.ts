import type { SupabaseClient } from "@supabase/supabase-js";
import { emailSchema, newPasswordSchema } from "@/shared/validation";
import type { HotelStatus } from "@/generated/prisma/enums";
import type { HotelRole, Permission } from "@/shared/permissions";
import { visitorClient } from "./accounts";
import { recordAudit } from "./audit";
import { withDb, type Db } from "./db";
import { AppError, ForbiddenError, ServerBusyError } from "./errors";
import { peopleWithMfa } from "./mfa";
import { planAccessIn } from "./plan-state";
import { READ_ONLY_MESSAGE, type PlanAccess } from "@/shared/access";

export interface HotelLink {
  id: string;
  name: string;
  timeZone: string;
  status: HotelStatus;
  /** A super user in a hotel for support counts as its owner. */
  role: HotelRole;
}

/** The logged-in person, reloaded from the database on every request. */
export interface Actor {
  sessionId: string;
  userId: string;
  name: string;
  email: string;
  isSuperUser: boolean;
  mustChangePassword: boolean;
  hotels: HotelLink[];
  /** The selected hotel, or null for a super user and for someone with no hotel. */
  hotel: HotelLink | null;
  /** Set while a super user has the selected hotel open for support. */
  support: { reason: string; startedAt: Date } | null;
  permissions: ReadonlySet<Permission>;
  /** Whether the hotel's plan has ended: active, grace or readonly. Null when there is no hotel or no plan. */
  plan: PlanAccess | null;
}

function idleMinutes(): number {
  const minutes = Number(process.env.SESSION_IDLE_MINUTES || 30);
  if (!Number.isInteger(minutes) || minutes < 1) {
    throw new Error("SESSION_IDLE_MINUTES must be a whole number of minutes, 1 or more.");
  }
  return minutes;
}

/** Supabase Auth could not be reached at all: no internet, or the service is down. Not a wrong password. */
const unreachable = (error: unknown) =>
  error instanceof Error && (error.name === "AuthRetryableFetchError" || /fetch failed/i.test(error.message));

/** Who the Supabase token says is asking. This alone gives no access. */
async function readToken(supabase: SupabaseClient) {
  const { data } = await supabase.auth.getClaims().catch((error: unknown) => {
    if (unreachable(error)) throw new ServerBusyError();
    throw error;
  });
  return data ? { userId: data.claims.sub, sessionId: data.claims.session_id, aal: data.claims.aal } : null;
}

/** Logs `supabase` in, which also saves the login in its cookies. */
export async function logIn(
  supabase: SupabaseClient,
  typedEmail: string,
  password: string,
): Promise<"done" | "code_needed"> {
  const wrong = new AppError("The email or password is not correct.");
  const email = emailSchema.safeParse(typedEmail).data;
  if (!email || !password) throw wrong;

  const { error } = await supabase.auth.signInWithPassword({ email, password }).catch((failure: unknown) => {
    if (unreachable(failure)) return { error: failure as Error & { code?: string } };
    throw failure;
  });
  if (error) {
    if (unreachable(error)) {
      throw new AppError("The login service could not be reached. Check the internet connection, then try again.");
    }
    if (error.code === "over_request_rate_limit") {
      throw new AppError("Too many logins right now. Wait a few minutes, then try again.");
    }
    if (error.code !== "invalid_credentials") throw error;
    // The password hook in the database (see the lockout migration) refuses a login
    // after too many wrong passwords and says so. Supabase's own message is different.
    const locked = error.message.startsWith("Too many wrong passwords.");
    // The typed email is not stored: people sometimes type a password there.
    await withDb({}, async (db) => {
      const [found] = await db.$queryRaw<{ id: string | null }[]>`
        select hms.auth_find_user_id(${email}) as id`;
      await recordAudit(db, {
        actorId: null,
        action: "login.failed",
        entityType: "user",
        entityId: found?.id,
      });
    });
    throw locked ? new AppError(error.message) : wrong;
  }

  const token = await readToken(supabase);
  if (!token) throw new Error("Supabase returned a login without a valid token.");
  // With two-step login on, the password alone gives no access: the app session starts once the code is checked.
  if (token.aal !== "aal2" && (await peopleWithMfa([token.userId])).has(token.userId)) return "code_needed";
  await finishLogin(supabase);
  return "done";
}

/** Starts the app session for a login that is complete: the password, and the code if the person uses one. */
export async function finishLogin(supabase: SupabaseClient): Promise<void> {
  const wrong = new AppError("The email or password is not correct.");
  const token = await readToken(supabase);
  if (!token) throw new Error("Supabase returned a login without a valid token.");
  const { userId, sessionId } = token;
  const known = await withDb({ userId }, async (db) => {
    if (!(await db.user.findUnique({ where: { id: userId } }))) return false;
    const idleSince = new Date(Date.now() - idleMinutes() * 60_000);
    const idle = await db.session.findMany({ where: { userId, lastSeenAt: { lt: idleSince } } });
    await db.session.deleteMany({ where: { userId, lastSeenAt: { lt: idleSince } } });
    for (const old of idle.filter((s) => s.supportReason && s.hotelId)) {
      await recordSupportEnd(db, userId, old.hotelId!, "timed out");
    }
    await db.session.createMany({ data: { id: sessionId, userId } });
    await recordAudit(db, {
      actorId: userId,
      action: "login.succeeded",
      entityType: "user",
      entityId: userId,
    });
    return true;
  });
  if (!known) {
    // The login exists in Supabase, but nobody added this person to the app.
    await supabase.auth.signOut({ scope: "local" });
    throw wrong;
  }
}

export async function logOut(supabase: SupabaseClient): Promise<void> {
  const actor = await findActor(supabase);
  if (actor) {
    await withDb(scopeOf(actor), async (db) => {
      await db.session.deleteMany({ where: { id: actor.sessionId } });
      if (actor.support && actor.hotel) {
        await recordSupportEnd(db, actor.userId, actor.hotel.id, "logged out");
      }
      await recordAudit(db, {
        actorId: actor.userId,
        action: "logout",
        entityType: "user",
        entityId: actor.userId,
      });
    });
  }
  await supabase.auth.signOut({ scope: "local" });
}

interface SessionRow {
  hotel_id: string | null;
  name: string;
  email: string;
  is_super_user: boolean;
  must_change_password: boolean;
}

/**
 * Who is asking, from the token and the app's own session. It all happens in ONE transaction, because the database may be
 * far away and every transaction costs several round trips: this used to be five or six of them for every page. Reading and
 * renewing the session gives the same result when it runs twice, so it is tried once more if the database timed out.
 */
export async function findActor(supabase: SupabaseClient): Promise<Actor | null> {
  const token = await readToken(supabase);
  if (!token) return null;
  const { userId, sessionId } = token;
  return withDb({ userId }, async (db) => {
    const [session] = await db.$queryRaw<SessionRow[]>`
      select * from hms.auth_use_session(${sessionId}::uuid, ${userId}::uuid, ${idleMinutes()}::int)`;
    if (!session) return null;

    const actor: Actor = {
      sessionId,
      userId,
      name: session.name,
      email: session.email,
      isSuperUser: session.is_super_user,
      mustChangePassword: session.must_change_password,
      hotels: [],
      hotel: null,
      support: null,
      permissions: new Set(),
      plan: null,
    };
    if (actor.mustChangePassword) return actor;
    if (actor.isSuperUser) return withSupport(db, actor, session.hotel_id);

    const links = await db.hotelMember.findMany({
      where: { userId, removedAt: null, hotel: { deletedAt: null } },
      select: {
        role: true,
        hotel: { select: { id: true, name: true, timeZone: true, status: true } },
      },
      orderBy: [{ hotel: { name: "asc" } }, { hotelId: "asc" }],
    });
    actor.hotels = links.map(({ role, hotel }) => ({ ...hotel, role }));
    const hotel = actor.hotels.find((h) => h.id === session.hotel_id) ?? actor.hotels[0];
    if (hotel) {
      actor.hotel = hotel;
      // From here the transaction acts in the hotel, as `scopeOf(actor)` would.
      await db.$executeRaw`select set_config('app.hotel_id', ${hotel.id}, true)`;
      const granted = await db.rolePermission.findMany({ where: { hotelId: hotel.id, role: hotel.role } });
      actor.permissions = new Set(granted.map((g) => g.permissionCode as Permission));
      actor.plan = await planAccessIn(db, hotel);
    }
    return actor;
  }, { retry: true });
}

/** A super user who gave a reason has one hotel open. It is theirs to act in as its owner. */
async function withSupport(db: Db, actor: Actor, hotelId: string | null): Promise<Actor> {
  if (!hotelId) return actor;
  const found = await db.session.findFirst({
    where: { id: actor.sessionId, hotelId, supportReason: { not: null } },
    include: { hotel: { select: { id: true, name: true, timeZone: true, status: true, deletedAt: true } } },
  });
  if (!found?.supportReason || !found.supportStartedAt || !found.hotel || found.hotel.deletedAt) {
    return actor;
  }
  const { id, name, timeZone, status } = found.hotel;
  actor.hotels = [{ id, name, timeZone, status, role: "owner" }];
  actor.hotel = actor.hotels[0]!;
  actor.support = { reason: found.supportReason, startedAt: found.supportStartedAt };
  // The database treats a super user with a hotel open for support as its owner (see scopeOf).
  await db.$executeRaw`select set_config('app.hotel_id', ${hotelId}, true)`;
  await db.$executeRaw`select set_config('app.support', 'on', true)`;
  const granted = await db.rolePermission.findMany({ where: { hotelId, role: "owner" } });
  actor.permissions = new Set(granted.map((g) => g.permissionCode as Permission));
  return actor;
}

/** The end of support access, with how it ended. */
export async function recordSupportEnd(db: Db, userId: string, hotelId: string, how: string) {
  // The database marks the entry as made during support only when told so.
  await db.$executeRaw`select set_config('app.support', 'on', true)`;
  await db.$executeRaw`select set_config('app.hotel_id', ${hotelId}, true)`;
  await recordAudit(db, {
    actorId: userId,
    hotelId,
    action: "support.ended",
    entityType: "hotel",
    entityId: hotelId,
    after: { how },
  });
}

/** Ends the person's other sessions. The current one stays logged in. */
export async function changePassword(
  supabase: SupabaseClient,
  actor: Actor,
  current: string,
  next: string,
): Promise<void> {
  const parsed = newPasswordSchema.safeParse(next);
  if (!parsed.success) throw new AppError(parsed.error.issues[0]!.message);

  const check = visitorClient();
  const { error: checkError } = await check.auth.signInWithPassword({
    email: actor.email,
    password: current,
  });
  if (checkError?.code === "invalid_credentials") {
    throw new AppError("The current password is not correct.");
  }
  if (checkError) throw checkError;
  await check.auth.signOut({ scope: "local" });
  if (current === next) {
    throw new AppError("Choose a password that is different from the current one.");
  }

  const { error } = await supabase.auth.updateUser({ password: next });
  if (error?.code === "weak_password") {
    throw new AppError("This password is too easy to guess. Choose another one.");
  }
  if (error) throw error;
  await supabase.auth.signOut({ scope: "others" });

  await withDb({ userId: actor.userId }, async (db) => {
    await db.user.updateMany({
      where: { id: actor.userId },
      data: { mustChangePassword: false },
    });
    await db.session.deleteMany({
      where: { userId: actor.userId, id: { not: actor.sessionId } },
    });
    await recordAudit(db, {
      actorId: actor.userId,
      action: "password.changed",
      entityType: "user",
      entityId: actor.userId,
    });
  });
}

export async function selectHotel(actor: Actor, hotelId: string): Promise<void> {
  assertPasswordChanged(actor);
  if (!actor.hotels.some((h) => h.id === hotelId)) throw new ForbiddenError();
  await withDb({ userId: actor.userId }, (db) =>
    db.session.updateMany({ where: { id: actor.sessionId }, data: { hotelId } }),
  );
}

// ------------------------------------------------------------------- checks
// Every service function starts with one of these. The database repeats them.

export function assertPasswordChanged(actor: Actor): void {
  if (actor.mustChangePassword) throw new ForbiddenError("Change your password first.");
}

export const SUSPENDED_MESSAGE =
  "This hotel is suspended. Contact the app owner to open it again.";

/** The check for anything that works inside a hotel. A super user is never held back by it. */
export function assertReady(actor: Actor): void {
  assertPasswordChanged(actor);
  if (actor.hotel?.status === "suspended" && !actor.isSuperUser) {
    throw new ForbiddenError(SUSPENDED_MESSAGE);
  }
}

/** Refuses adding or changing anything once the plan has ended and its grace period is over. A super user is never held back. */
export function assertWritable(actor: Actor): void {
  assertReady(actor);
  if (actor.plan?.state === "readonly" && !actor.isSuperUser) throw new ForbiddenError(READ_ONLY_MESSAGE);
}

export function assertSuperUser(actor: Actor): void {
  assertReady(actor);
  if (!actor.isSuperUser) throw new ForbiddenError();
}

/** Returns the selected hotel, so callers cannot forget which one they act on. */
export function requirePermission(actor: Actor, permission: Permission): HotelLink {
  assertReady(actor);
  if (!actor.hotel || !actor.permissions.has(permission)) throw new ForbiddenError();
  return actor.hotel;
}

export function scopeOf(actor: Actor): {
  userId: string;
  hotelId: string | null;
  support: boolean;
} {
  return { userId: actor.userId, hotelId: actor.hotel?.id ?? null, support: actor.support !== null };
}
