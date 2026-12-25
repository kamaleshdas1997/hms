import { z } from "zod";
import type { RoomBlock } from "./bookings";
import type { Day } from "./offline";

export const ROOM_STATUSES = ["clean", "dirty", "repair"] as const;
export type RoomStatusName = (typeof ROOM_STATUSES)[number];
export const ROOM_STATUS_LABEL: Record<RoomStatusName, string> = { clean: "Clean", dirty: "Dirty", repair: "Under repair" };

const uuid = z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i);
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

/** The state of one room. `id` is the room's id: a room has one state, and the latest `changedAt` wins. */
export const roomStatusSchema = z
  .object({
    id: uuid,
    status: z.enum(ROOM_STATUSES),
    note: z.string().trim().max(200).default(""),
    repairFrom: day.nullable().optional(),
    repairTo: day.nullable().optional(),
    changedAt: z.iso.datetime(),
  })
  .superRefine((v, ctx) => {
    if (v.status === "repair") {
      if (!v.repairFrom || !v.repairTo) ctx.addIssue({ code: "custom", message: "Enter the first night of the repair and the day the room should be ready." });
      else if (v.repairTo <= v.repairFrom) ctx.addIssue({ code: "custom", message: "The room must be ready after the repair starts." });
    }
  });
export type RoomStatusData = z.infer<typeof roomStatusSchema>;
export interface RoomStatusRecord extends RoomStatusData {
  hotelId: string;
  updatedAt: string;
}

/** The repairs, as blocks the calendar and the free-room check understand. */
export function repairBlocks(statuses: Pick<RoomStatusData, "id" | "status" | "repairFrom" | "repairTo">[]): RoomBlock[] {
  return statuses.flatMap((s) => (s.status === "repair" && s.repairFrom && s.repairTo ? [{ roomId: s.id, from: s.repairFrom, to: s.repairTo, kind: "repair" as const }] : []));
}

/** Bookings that hold the room on a night of the repair. They are listed to staff, not cancelled. */
export function bookingsAffected<B extends { status: string; nights: { roomId: string; date: Day }[] }>(bookings: B[], roomId: string, from: Day, to: Day): B[] {
  return bookings.filter((b) => b.status !== "cancelled" && b.status !== "no_show" && b.nights.some((n) => n.roomId === roomId && n.date >= from && n.date < to));
}
