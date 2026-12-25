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
  deviceTime: z.iso.datetime(),
});

export const syncBatchSchema = z.object({
  deviceId: uuid,
  hotelId: uuid,
  sentAt: z.iso.datetime(),
  changes: z.array(syncChangeSchema).min(1).max(MAX_BATCH),
});

export type SyncChange = z.infer<typeof syncChangeSchema>;
export type SyncBatch = z.infer<typeof syncBatchSchema>;

export interface SyncResult {
  id: string;
  status: "applied" | "rejected";
  reason?: string;
}
export interface SyncReply {
  results: SyncResult[];
  serverTime: string;
  clockSkewSeconds: number;
}
