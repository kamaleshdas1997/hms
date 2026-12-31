import { describe, expect, it } from "vitest";
import { firstInvalid, nameProblem, phoneProblem, validateBooking, type BookingInput, type GuestInput } from "@/shared/booking-validation";

const guest = (patch: Partial<GuestInput> = {}): GuestInput => ({
  key: "g1", name: "Asha Rao", phone: "98450 12345", address: "", nationality: "Indian", foreign: {},
  idType: "aadhaar", idTypeOther: "", idNumber: "234567890123", photosPicked: 1, ...patch,
});
const form = (patch: Partial<BookingInput> = {}): BookingInput => ({
  guests: [guest()], mainKey: "g1", canGuests: true, askId: true, mainSavedLast4: "", mainSavedPhotos: 0, photosOff: false,
  checkIn: "2027-03-10", checkOut: "2027-03-12", needsRoom: true, roomFree: true, priceTyped: "", priceAsked: true,
  paidNow: "", paidAsked: true, totalPaise: 300_000, advanceOk: false, signature: false, signatureConsent: false, ...patch,
});

describe("a booking that is right", () => {
  it("has nothing wrong", () => {
    expect(validateBooking(form())).toEqual({});
  });
  it("does not ask for an ID photo, or its agreement, for a guest whose photos cannot be saved", () => {
    expect(validateBooking(form({ guests: [guest({ photosPicked: 0 })], photosOff: true }))).toEqual({});
  });
  it("does not ask for a photo again when the guest already has one saved or waiting", () => {
    expect(validateBooking(form({ guests: [guest({ photosPicked: 0 })], mainSavedPhotos: 1 }))).toEqual({});
  });
  it("does not ask for the ID of an old booking whose guests and ID did not change", () => {
    expect(validateBooking(form({ askId: false, guests: [guest({ idType: "", idNumber: "", photosPicked: 0 })] }))).toEqual({});
  });
  it("asks for no ID at all of someone who may not save guests", () => {
    expect(validateBooking(form({ canGuests: false, guests: [guest({ idType: "", idNumber: "", photosPicked: 0 })] }))).toEqual({});
  });
});

describe("the guest's name and phone", () => {
  it("needs a name of letters", () => {
    expect(nameProblem("")).toMatch(/Enter the guest's name/);
    expect(nameProblem("   ")).toMatch(/Enter/);
    expect(nameProblem("A")).toMatch(/at least 2/);
    expect(nameProblem("1234")).toMatch(/only have letters/);
    expect(nameProblem("Asha <b>")).toMatch(/only have letters/);
    expect(nameProblem("x".repeat(121))).toMatch(/at most 120/);
  });
  it("takes real names from any language", () => {
    for (const name of ["Asha Rao", "D'Souza", "Mary-Ann O. Smith", "ಕಮಲೇಶ್ ದಾಸ್", "José Núñez", "कमलेश दास"]) expect(nameProblem(name)).toBeNull();
  });
  it("needs a phone number of 7 to 15 digits", () => {
    expect(phoneProblem("")).toMatch(/Enter the phone/);
    expect(phoneProblem("12345")).toMatch(/7 to 15 digits/);
    expect(phoneProblem("1".repeat(16))).toMatch(/7 to 15 digits/);
    expect(phoneProblem("98450-abc12")).toMatch(/only have digits/);
    for (const phone of ["98450 12345", "+91 98450 12345", "(080) 2345-6789", "9845012345"]) expect(phoneProblem(phone)).toBeNull();
  });
  it("names the second guest by number", () => {
    const errors = validateBooking(form({ guests: [guest(), guest({ key: "g2", name: "", phone: "" })] }));
    expect(errors["g2.name"]).toBe("Enter guest 2's name.");
    expect(errors["g2.phone"]).toBe("Enter the phone number.");
    expect(errors["g1.name"]).toBeUndefined();
  });
});

describe("the ID of the main guest", () => {
  it("needs a type, a number and a photo", () => {
    const errors = validateBooking(form({ guests: [guest({ idType: "", idNumber: "", photosPicked: 0 })] }));
    expect(errors["g1.idType"]).toBe("Choose the type of the guest's ID.");
    expect(errors["g1.photos"]).toBe("Add at least one photo of the guest's ID.");
  });
  it("needs the number once the type is chosen, unless one is already saved", () => {
    expect(validateBooking(form({ guests: [guest({ idNumber: "" })] }))["g1.idNumber"]).toBe("Enter the guest's ID number.");
    expect(validateBooking(form({ guests: [guest({ idNumber: "" })], mainSavedLast4: "9012" }))["g1.idNumber"]).toBeUndefined();
  });
  it("checks the number for its type", () => {
    expect(validateBooking(form({ guests: [guest({ idNumber: "1234" })] }))["g1.idNumber"]).toBe("An Aadhaar number has 12 digits.");
    expect(validateBooking(form({ guests: [guest({ idType: "passport", idNumber: "ab" })] }))["g1.idNumber"]).toMatch(/passport number/);
  });
  it("needs the name of an ID of the type Others", () => {
    expect(validateBooking(form({ guests: [guest({ idType: "other", idNumber: "ABC123" })] }))["g1.idTypeOther"]).toMatch(/name of the ID/);
  });
  it("checks a number typed for another guest too, but asks nothing else of them", () => {
    const errors = validateBooking(form({ guests: [guest(), guest({ key: "g2", idType: "aadhaar", idNumber: "12", photosPicked: 0 })] }));
    expect(errors["g2.idNumber"]).toBe("An Aadhaar number has 12 digits.");
    expect(errors["g2.photos"]).toBeUndefined();
    expect(validateBooking(form({ guests: [guest(), guest({ key: "g2", idType: "", idNumber: "234567890123", photosPicked: 0 })] }))["g2.idType"]).toBe("Choose the type of ID.");
  });
});

describe("a foreign guest", () => {
  const foreign = { nationality: "British" };
  it("needs the Form C details, each in its own field", () => {
    const errors = validateBooking(form({ guests: [guest({ ...foreign })] }));
    expect(errors["g1.dateOfBirth"]).toMatch(/date of birth/);
    expect(errors["g1.passportNo"]).toMatch(/passport number/);
    expect(errors["g1.visaExpiry"]).toMatch(/visa expiry/);
    expect(errors["g1.visaIssueDate"]).toBeUndefined(); // optional
  });
  it("needs a date to be a date", () => {
    const errors = validateBooking(form({ guests: [guest({ ...foreign, foreign: { dateOfBirth: "31/02/1990" } })] }));
    expect(errors["g1.dateOfBirth"]).toBe("Date of birth must be a date.");
  });
});

describe("the stay", () => {
  it("needs both dates, real ones, with checkout after check-in", () => {
    expect(validateBooking(form({ checkIn: "" })).checkIn).toBe("Choose the check-in date.");
    expect(validateBooking(form({ checkOut: "" })).checkOut).toBe("Choose the checkout date.");
    expect(validateBooking(form({ checkIn: "2027-02-31" })).checkIn).toBe("The check-in date is not a date.");
    expect(validateBooking(form({ checkOut: "2027-03-10" })).checkOut).toBe("Checkout must be after check-in.");
    expect(validateBooking(form({ checkOut: "2027-03-09" })).checkOut).toBe("Checkout must be after check-in.");
  });
  it("needs a free room, unless the stay moves between rooms", () => {
    expect(validateBooking(form({ roomFree: false })).room).toBe("Choose a room that is free on those dates.");
    expect(validateBooking(form({ roomFree: false, needsRoom: false })).room).toBeUndefined();
  });
});

describe("the price and the payment", () => {
  it("takes an empty price (the listed one) or rupees, and refuses anything else", () => {
    expect(validateBooking(form({ priceTyped: "" })).price).toBeUndefined();
    expect(validateBooking(form({ priceTyped: "1,500.50" })).price).toBeUndefined();
    expect(validateBooking(form({ priceTyped: "abc" })).price).toMatch(/as rupees/);
    expect(validateBooking(form({ priceTyped: "-5" })).price).toMatch(/as rupees/);
    expect(validateBooking(form({ priceTyped: "12.345" })).price).toMatch(/as rupees/);
    expect(validateBooking(form({ priceTyped: "abc", priceAsked: false })).price).toBeUndefined();
  });
  it("takes an empty payment, or rupees up to the total", () => {
    expect(validateBooking(form({ paidNow: "" })).paidNow).toBeUndefined();
    expect(validateBooking(form({ paidNow: "500" })).paidNow).toBeUndefined();
    expect(validateBooking(form({ paidNow: "five hundred" })).paidNow).toMatch(/as rupees/);
  });
  it("asks the person to tick the advance box when more than the total is paid", () => {
    expect(validateBooking(form({ paidNow: "3000.01" })).advanceOk).toMatch(/more than the total/);
    expect(validateBooking(form({ paidNow: "3000.01", advanceOk: true })).advanceOk).toBeUndefined();
    expect(validateBooking(form({ paidNow: "3000" })).advanceOk).toBeUndefined();
  });
  it("does not check a payment that is not asked", () => {
    expect(validateBooking(form({ paidNow: "zzz", paidAsked: false })).paidNow).toBeUndefined();
  });
});

describe("the signature", () => {
  it("needs the guest's agreement once one is drawn", () => {
    expect(validateBooking(form({ signature: true })).signatureConsent).toMatch(/agrees to the signature/);
    expect(validateBooking(form({ signature: true, signatureConsent: true })).signatureConsent).toBeUndefined();
    expect(validateBooking(form({ signature: false })).signatureConsent).toBeUndefined();
  });
});

describe("where to take the person first", () => {
  it("is the field that is first on the screen, not the first found", () => {
    const errors = validateBooking(form({ checkOut: "", guests: [guest({ phone: "" })] }));
    expect(firstInvalid(errors, ["g1.name", "g1.phone", "checkIn", "checkOut"])).toBe("g1.phone");
    expect(firstInvalid({}, ["g1.name"])).toBeNull();
    expect(firstInvalid({ other: "x" }, ["g1.name"])).toBe("other");
  });
});
