import { randomUUID } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";
import type { Actor } from "@/server/auth";
import { withDb } from "@/server/db";
import { listGuests, revealIdNumber, saveGuest } from "@/server/guests";
import { idNumberProblem, lastFour, mainGuestIdProblem, maskedId, normaliseIdNumber } from "@/shared/guest-id";
import { admin, createHotel, createSuperUser, type TestHotel, inHotel } from "./helpers";

describe("ID numbers", () => {
  it("checks the number for its type", () => {
    expect(idNumberProblem("aadhaar", "", "1234 5678 9012")).toBeNull();
    expect(idNumberProblem("aadhaar", "", "1234")).toContain("12 digits");
    expect(idNumberProblem("passport", "", "K1234567")).toBeNull();
    expect(idNumberProblem("passport", "", "12")).toContain("6 to 12");
    expect(idNumberProblem("driving_licence", "", "KA01 20110012345")).toBeNull();
    expect(idNumberProblem("driving_licence", "", "short")).toContain("8 to 20");
    expect(idNumberProblem("other", "Voter ID", "ABC1234567")).toBeNull();
    expect(idNumberProblem("other", "", "ABC1234567")).toContain("name of the ID");
    expect(idNumberProblem("", "", "123")).toContain("Choose the type");
    expect(idNumberProblem("aadhaar", "", "  ")).toContain("Enter the ID number");
  });

  it("keeps an Aadhaar number as digits and other numbers in capitals, and shows only the last 4", () => {
    expect(normaliseIdNumber("aadhaar", " 1234-5678 9012 ")).toBe("123456789012");
    expect(normaliseIdNumber("passport", "k1234567")).toBe("K1234567");
    expect(lastFour("123456789012")).toBe("9012");
    expect(maskedId("9012")).toBe("•••• 9012");
    expect(maskedId("")).toBe("");
  });

  it("asks the main guest for a type, a number and one photo, and says which is missing", () => {
    const full = { idType: "aadhaar", idTypeOther: "", idNumber: "123456789012", savedLast4: "", photos: 1 };
    expect(mainGuestIdProblem(full)).toBeNull();
    expect(mainGuestIdProblem({ ...full, idType: "" })).toContain("type");
    expect(mainGuestIdProblem({ ...full, idType: "other" })).toContain("name of the guest's ID");
    expect(mainGuestIdProblem({ ...full, idNumber: "" })).toContain("number");
    expect(mainGuestIdProblem({ ...full, idNumber: "", savedLast4: "9012" })).toBeNull(); // saved earlier
    expect(mainGuestIdProblem({ ...full, photos: 0 })).toContain("photo");
    expect(mainGuestIdProblem({ ...full, idNumber: "12" })).toContain("12 digits");
  });
});

let hotel: TestHotel;
let owner: Actor;
const run = <T>(actor: Actor, fn: (db: Parameters<Parameters<typeof withDb>[1]>[0]) => Promise<T>) => withDb({ userId: actor.userId, hotelId: actor.hotel!.id }, fn);

beforeAll(async () => {
  hotel = await createHotel(await createSuperUser(), "Guest ID Hotel");
  owner = await hotel.owner();
});

describe("a guest's ID on the server", () => {
  it("is kept encrypted, with only the last 4 characters readable, and never shown in a list", async () => {
    const id = randomUUID();
    await run(owner, (db) => saveGuest(db, owner, { id, name: "Ravi", phone: "9000000001", idType: "aadhaar", idNumber: "1234 5678 9012" }));
    const stored = (await inHotel(hotel).query("select id_type, id_number_enc, id_last4 from guests where id = $1", [id])).rows[0];
    expect(stored.id_type).toBe("aadhaar");
    expect(stored.id_last4).toBe("9012");
    expect(stored.id_number_enc).not.toContain("123456789012");
    expect(stored.id_number_enc.length).toBeGreaterThan(20);
    const listed = (await listGuests(owner)).find((g) => g.id === id)!;
    expect(listed.idLast4).toBe("9012");
    expect(JSON.stringify(listed)).not.toContain("123456789012");
    expect(listed).not.toHaveProperty("idNumber");
  });

  it("is shown in full only with the permission, each look is logged, and the number is not in the log", async () => {
    const id = randomUUID();
    await run(owner, (db) => saveGuest(db, owner, { id, name: "Meena", phone: "9000000002", idType: "passport", idNumber: "k1234567" }));
    expect(await revealIdNumber(owner, id)).toEqual({ type: "passport", typeOther: "", number: "K1234567" });
    const without = { ...owner, permissions: new Set([...owner.permissions].filter((p) => p !== "guest.view_id")) } as Actor;
    await expect(revealIdNumber(without, id)).rejects.toThrow("permission");
    const log = await admin.query("select after from audit_log where entity_id = $1 and action = 'guest.id_number_viewed'", [id]);
    expect(log.rowCount).toBe(1);
    expect(JSON.stringify(await admin.query("select before, after from audit_log where entity_id = $1", [id]).then((r) => r.rows))).not.toContain("K1234567");
  });

  it("refuses a number that does not fit its type, and a type 'other' with no name", async () => {
    await expect(run(owner, (db) => saveGuest(db, owner, { id: randomUUID(), name: "A", phone: "1", idType: "aadhaar", idNumber: "12" }))).rejects.toThrow("12 digits");
    await expect(run(owner, (db) => saveGuest(db, owner, { id: randomUUID(), name: "B", phone: "1", idType: "other", idTypeOther: "", idNumber: "ABC12345" }))).rejects.toThrow("name of the ID");
  });

  it("keeps the saved number when a later save types none, and replaces it when one is typed", async () => {
    const id = randomUUID();
    await run(owner, (db) => saveGuest(db, owner, { id, name: "Kavi", phone: "9000000003", idType: "driving_licence", idNumber: "KA0120110012345" }));
    await run(owner, (db) => saveGuest(db, owner, { id, name: "Kavi", phone: "9000000003", idType: "driving_licence", address: "MG Road" }, { name: "Kavi", phone: "9000000003", address: "" }));
    expect((await revealIdNumber(owner, id)).number).toBe("KA0120110012345");
    await run(owner, (db) => saveGuest(db, owner, { id, name: "Kavi", phone: "9000000003", idType: "driving_licence", address: "MG Road", idNumber: "KA0120110099999" }));
    expect((await revealIdNumber(owner, id)).number).toBe("KA0120110099999");
  });
});
