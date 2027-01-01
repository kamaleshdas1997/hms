import { randomUUID } from "node:crypto";
import type { Db } from "./db";
import { auditLog } from "./schema";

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

const json = (value?: Record<string, unknown>) => value && (withoutSecrets(value) as Record<string, unknown>);

/** Every change goes through here, in the same transaction as the change itself. */
export async function recordAudit(db: Db, entry: AuditEntry): Promise<void> {
  await recordAudits(db, [entry]);
}

/** Many entries in one query, for a change that touches many rows. */
export async function recordAudits(db: Db, entries: AuditEntry[]): Promise<void> {
  if (!entries.length) return;
  const rows = entries.map((entry) => ({
    id: randomUUID(),
    hotelId: entry.hotelId,
    actorUserId: entry.actorId,
    action: entry.action,
    entityType: entry.entityType,
    entityId: entry.entityId,
    before: json(entry.before),
    after: json(entry.after),
  }));
  await db.insert(auditLog).values(rows);
}
