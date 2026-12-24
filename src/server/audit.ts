import { randomUUID } from "node:crypto";
import type { Prisma } from "@/generated/prisma/client";
import type { Db } from "./db";

export interface AuditEntry {
  /** Null only for a failed login. */
  actorId: string | null;
  hotelId?: string | null;
  action: string;
  entityType: string;
  entityId?: string | null;
  before?: Record<string, unknown>;
  after?: Record<string, unknown>;
}

const SECRET_KEY = /password|token|secret|hash|photo/i;

function withoutSecrets(value: unknown): unknown {
  if (value === null || typeof value !== "object" || value instanceof Date) return value;
  if (Array.isArray(value)) return value.map(withoutSecrets);
  return Object.fromEntries(
    Object.entries(value).map(([key, v]) => [
      key,
      SECRET_KEY.test(key) ? "[hidden]" : withoutSecrets(v),
    ]),
  );
}

/** Every change goes through here, in the same transaction as the change itself. */
export async function recordAudit(db: Db, entry: AuditEntry): Promise<void> {
  const json = (value?: Record<string, unknown>) =>
    value && (withoutSecrets(value) as Prisma.InputJsonObject);
  await db.auditEntry.createMany({
    data: {
      id: randomUUID(),
      hotelId: entry.hotelId,
      actorUserId: entry.actorId,
      action: entry.action,
      entityType: entry.entityType,
      entityId: entry.entityId,
      before: json(entry.before),
      after: json(entry.after),
    },
  });
}
