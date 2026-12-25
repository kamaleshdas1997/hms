import { z } from "zod";

export const MAX_BATCH = 50;
/** A device clock further than this from the server's is flagged. */
export const CLOCK_WARNING_SECONDS = 300;

const uuid = z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i);

export const syncChangeSchema = z.object({
  id: uuid,
  table: z.string().min(1).max(60),
  recordId: z.string().min(1).max(80),
  op: z.enum(["put", "delete"]),
  record: z.record(z.string(), z.unknown()).optional(),
  /** The record as the device last had it from the server. Lets the server see which fields changed. */
  base: z.record(z.string(), z.unknown()).optional(),
  /** The earlier refused or conflicting change this one answers. */
  resolves: uuid.optional(),
  deviceTime: z.iso.datetime(),
});

export const syncBatchSchema = z.object({
  deviceId: uuid,
  /** Proves the device without a login. Only ever used to hand over work after access ended. */
  deviceSecret: z.string().min(16).max(200),
  hotelId: uuid,
  sentAt: z.iso.datetime(),
  changes: z.array(syncChangeSchema).min(1).max(MAX_BATCH),
});

export type SyncChange = z.infer<typeof syncChangeSchema>;
export type SyncBatch = z.infer<typeof syncBatchSchema>;

/** Two people changed the same field. The server's value stays; the second person picks. */
export interface FieldConflict {
  field: string;
  serverValue: unknown;
  yourValue: unknown;
}
/** One way out of a refused change. A patch is applied to the change, which is then sent again. */
export interface Choice {
  label: string;
  patch?: Record<string, unknown>;
}
export interface SyncResult {
  id: string;
  status: "applied" | "rejected" | "held";
  reason?: string;
  /** With "applied": the fields the server kept its own value for. */
  conflicts?: FieldConflict[];
  /** With "rejected": what the person can do about it. */
  choices?: Choice[];
}
export interface SyncReply {
  results: SyncResult[];
  serverTime: string;
  clockSkewSeconds: number;
  /** True when the person can no longer log in: the changes were kept for the owner to review. */
  accessEnded?: boolean;
}

/** What the server says when it refuses a device altogether. */
export type DeviceProblem = "device_removed" | "device_unknown";
