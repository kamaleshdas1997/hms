import { describe, expect, it } from "vitest";
import { availabilityByType, roomWarning, suggestAlternatives } from "@/shared/availability";

const rooms = [
  { id: "d1", hidden: false, roomTypeId: "dbl" }, { id: "d2", hidden: false, roomTypeId: "dbl" },
  { id: "s1", hidden: false, roomTypeId: "ste" }, { id: "h1", hidden: true, roomTypeId: "dbl" },
];
const types = [{ id: "dbl", name: "Double", hidden: false }, { id: "ste", name: "Suite", hidden: false }, { id: "none", name: "Empty", hidden: false }];
const stay = (id: string, roomId: string, dates: string[], status = "booked") => ({ id, status: status as "booked", nights: dates.map((date) => ({ roomId, date })) as never });

describe("availability by room type", () => {
  const bookings = [stay("a", "d1", ["2027-03-10", "2027-03-11"]), stay("b", "d2", ["2027-03-12"], "cancelled")];
  it("counts the free rooms of each type for the dates, leaving out hidden rooms and types with no rooms", () => {
    const r = availabilityByType(rooms, types, bookings, "2027-03-10", "2027-03-12");
    expect(r.map((t) => [t.name, t.free.length, t.total])).toEqual([["Double", 1, 2], ["Suite", 1, 1]]);
  });
  it("lets a guest arrive on the day another leaves, and frees rooms of cancelled bookings", () => {
    const r = availabilityByType(rooms, types, bookings, "2027-03-12", "2027-03-13");
    expect(r[0]!.free.map((x) => x.id)).toEqual(["d1", "d2"]);
  });
  it("does not offer a room under repair", () => {
    const r = availabilityByType(rooms, types, [], "2027-03-10", "2027-03-11", [{ roomId: "s1", from: "2027-03-01", to: "2027-03-20", kind: "repair" }]);
    expect(r.find((t) => t.typeId === "ste")!.free).toHaveLength(0);
  });
});

describe("alternatives", () => {
  const bookings = [stay("a", "d1", ["2027-03-11"]), stay("b", "d2", ["2027-03-12"])];
  it("offers another type for the whole stay, and the wanted type for fewer nights", () => {
    const s = suggestAlternatives(rooms, types, bookings, "dbl", "2027-03-10", "2027-03-13");
    expect(s).toEqual([
      { kind: "other-type", typeId: "ste", typeName: "Suite", checkIn: "2027-03-10", checkOut: "2027-03-13", nights: 3 },
      { kind: "shorter-stay", typeId: "dbl", typeName: "Double", checkIn: "2027-03-10", checkOut: "2027-03-12", nights: 2 },
    ]);
  });
  it("offers nothing for an empty stay", () => {
    expect(suggestAlternatives(rooms, types, [], "dbl", "2027-03-10", "2027-03-10")).toEqual([]);
  });
});

describe("warnings", () => {
  it("warn for a dirty or repair room only when the stay starts today or earlier", () => {
    expect(roomWarning("dirty", "2027-03-10", "2027-03-10")).toContain("dirty");
    expect(roomWarning("repair", "2027-03-10", "2027-03-10")).toContain("repair");
    expect(roomWarning("dirty", "2027-03-11", "2027-03-10")).toBeNull();
    expect(roomWarning("clean", "2027-03-10", "2027-03-10")).toBeNull();
  });
});
