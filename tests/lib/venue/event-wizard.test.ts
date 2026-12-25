import { describe, it, expect } from "vitest";
import {
  initialWizardState,
  nameChanged,
  validateStep,
  wizardWho,
  wizardStepTitles,
  wizardOrganizers,
  emptyOrganizerDraft,
  WIZARD_STEP_COUNT,
  contactFromOrganizers,
  PAST_DATE_ERROR,
  type WizardState,
} from "@/lib/venue/event-wizard";

function state(partial: Partial<WizardState> = {}): WizardState {
  return { ...initialWizardState(), ...partial };
}

describe("initialWizardState", () => {
  it("starts with no type, no seating mode, a default guest count, and any preset room ids pre-checked", () => {
    const s = initialWizardState(["r1"]);
    expect(s.type).toBeNull();
    expect(s.seatingMode).toBeNull();
    expect(s.guestCount).toBe(120);
    expect(s.roomIds).toEqual(["r1"]);
    expect(s.status).toBe("preparation");
  });

  it("defaults to no preset rooms when none are given", () => {
    expect(initialWizardState().roomIds).toEqual([]);
  });
});

describe("nameChanged", () => {
  it("suggests a transliterated username from the name until the username is hand-edited", () => {
    const result = nameChanged(state(), "Ивана & Марко");
    expect(result.name).toBe("Ивана & Марко");
    expect(result.username).toBe("ivana-marko");
  });

  it("stops recomputing the suggestion once the venue has touched the username field", () => {
    const touched = state({ usernameTouched: true, username: "custom-name" });
    const result = nameChanged(touched, "Ивана & Марко");
    expect(result.username).toBe("custom-name");
  });
});

describe("validateStep", () => {
  it("step 0 requires a type", () => {
    expect(validateStep(0, state())).toBe("Изберете тип на настан");
    expect(validateStep(0, state({ type: "wedding" }))).toBeNull();
  });

  it("step 1 requires a seating mode (Project A §1)", () => {
    expect(validateStep(1, state())).toBe("Изберете начин на седење");
    expect(validateStep(1, state({ seatingMode: "full" }))).toBeNull();
    expect(validateStep(1, state({ seatingMode: "mini" }))).toBeNull();
  });

  it("step 2 requires a name, worded for weddings vs other types", () => {
    expect(validateStep(2, state({ type: "wedding" }))).toBe("Внесете ги имињата на младенците");
    expect(validateStep(2, state({ type: "birthday" }))).toBe("Внесете име на прославата");
    expect(validateStep(2, state({ type: "wedding", name: "Ана и Петар" }))).toBeNull();
  });

  it("step 3 requires a date, a start and an end time (0191), for full and mini events alike", () => {
    expect(validateStep(3, state())).toBe("Изберете датум");
    expect(validateStep(3, state({ date: "2027-06-01" }))).toBe("Внесете почеток на настанот.");
    expect(validateStep(3, state({ date: "2027-06-01", startTime: "18:00" }))).toBe("Внесете крај на настанот.");
    expect(validateStep(3, state({ date: "2027-06-01", endTime: "23:00" }))).toBe("Внесете почеток на настанот.");
    expect(validateStep(3, state({ date: "2027-06-01", startTime: "18:00", endTime: "23:00" }))).toBeNull();
    // An end at or before the start is the next day's, not an error.
    expect(validateStep(3, state({ date: "2027-06-01", startTime: "18:00", endTime: "02:00" }))).toBeNull();
    expect(validateStep(3, state({ seatingMode: "mini", date: "2027-06-01", startTime: "18:00" }))).toBe("Внесете крај на настанот.");
  });

  it("step 4 (guests) and step 6 (menu) have no required fields; step 5 (rooms) none either for a full event with no rooms picked yet", () => {
    expect(validateStep(4, state({ seatingMode: "full" }))).toBeNull();
    expect(validateStep(5, state({ seatingMode: "full" }))).toBeNull();
    expect(validateStep(6, state({ seatingMode: "full" }))).toBeNull();
  });

  it("step 5: a full event needs every selected room's layout resolved (picked or built)", () => {
    expect(validateStep(5, state({ seatingMode: "full", roomIds: ["r1"] }))).toBe(
      "Изберете или создајте распоред за секоја избрана сала",
    );
    expect(validateStep(5, state({ seatingMode: "full", roomIds: ["r1"], roomLayouts: { r1: [] } }))).toBeNull();
    // Without seating in the package there is no layout to choose.
    expect(validateStep(5, state({ seatingMode: "full", roomIds: ["r1"] }), undefined, false)).toBeNull();
    expect(validateStep(5, state({ seatingMode: "full", roomIds: ["r1", "r2"], roomLayouts: { r1: [] } }))).toBe(
      "Изберете или создајте распоред за секоја избрана сала",
    );
    expect(
      validateStep(5, state({ seatingMode: "full", roomIds: ["r1", "r2"], roomLayouts: { r1: [], r2: [] } })),
    ).toBeNull();
  });

  it("a mini-event additionally requires a start time (step 3) and exactly one room (step 5, Project B §2)", () => {
    expect(validateStep(3, state({ seatingMode: "mini", date: "2027-06-01" }))).toBe("Внесете почеток на настанот.");
    expect(validateStep(3, state({ seatingMode: "mini", date: "2027-06-01", startTime: "18:00", endTime: "22:00" }))).toBeNull();

    expect(validateStep(5, state({ seatingMode: "mini" }))).toBe("Изберете една сала");
    expect(validateStep(5, state({ seatingMode: "mini", roomIds: ["r1", "r2"] }))).toBe("Изберете една сала");
    expect(validateStep(5, state({ seatingMode: "mini", roomIds: ["r1"] }))).toBeNull();
  });

  it("step 7 rejects a deposit larger than the total price", () => {
    expect(validateStep(7, state({ totalPrice: "100", depositPaid: "150" }))).toBe(
      "Капарот не може да биде поголем од вкупната цена.",
    );
    expect(validateStep(7, state({ totalPrice: "100", depositPaid: "50" }))).toBeNull();
    expect(validateStep(7, state())).toBeNull();
  });

  it("step 7: a price of 0 is a price, so no deposit can be above it (T1.3)", () => {
    expect(validateStep(7, state({ totalPrice: "0", depositPaid: "50" }))).toBe("Капарот не може да биде поголем од вкупната цена.");
    expect(validateStep(7, state({ totalPrice: "0", depositPaid: "0" }))).toBeNull();
  });

  it("step 3 refuses a past date unless it is entered on purpose (T1.3)", () => {
    const past = { date: "2026-12-18", startTime: "18:00", endTime: "23:00" };
    expect(validateStep(3, state(past), "2026-12-19")).toBe(PAST_DATE_ERROR);
    expect(validateStep(3, state({ ...past, allowPast: true }), "2026-12-19")).toBeNull();
    expect(validateStep(3, state({ ...past, date: "2026-12-19" }), "2026-12-19")).toBeNull();
  });

  it("the contact step copies the organizers, and keeps what was typed by hand (T1.3)", () => {
    const first = contactFromOrganizers(state({ ...org1, orgPhone: "070 111 222" }), null);
    expect(first).toMatchObject({ email: "ana@example.com", phone: "070 111 222" });
    const edited = state({ ...org1, orgEmail: "new@example.com", orgPhone: "070 999 999", contactEmail: "hand@example.com", contactPhone: first.phone });
    expect(contactFromOrganizers(edited, first)).toMatchObject({ email: "hand@example.com", phone: "070 999 999" });
  });

  const org1 = { orgName: "Ана Петрова", orgEmail: "ana@example.com", username: "ana-petar", password: "a-strong-password" };

  it("step 8 requires the organizer's name and e-mail, a username and a password of at least 10 characters", () => {
    expect(validateStep(8, state())).toBe("Внесете име и презиме.");
    expect(validateStep(8, state({ orgName: "Ана" }))).toBe("Внесете е-пошта.");
    expect(validateStep(8, state({ orgName: "Ана", orgEmail: "not-an-email" }))).toBe("Внесете валидна е-пошта.");
    expect(validateStep(8, state({ orgName: "Ана", orgEmail: "ana@example.com" }))).toBe("Внесете корисничко име");
    expect(validateStep(8, state({ ...org1, password: "short" }))).toBe("Лозинката мора да има најмалку 10 знаци.");
    expect(validateStep(8, state(org1))).toBeNull();
  });

  it("step 8 checks the optional second organizer too: required fields, distinct username, distinct role", () => {
    const second = { ...emptyOrganizerDraft(), fullName: "Петар", email: "petar@example.com", username: "petar", password: "another-strong-pw" };
    expect(validateStep(8, state({ ...org1, organizer2: emptyOrganizerDraft() }))).toBe("Втор организатор: внесете име и презиме.");
    expect(validateStep(8, state({ ...org1, organizer2: second }))).toBeNull();
    expect(validateStep(8, state({ ...org1, organizer2: { ...second, username: "Ana-Petar" } }))).toBe(
      "Двајцата организатори мора да имаат различно корисничко име.",
    );
    expect(validateStep(8, state({ ...org1, orgParty: "bride", organizer2: { ...second, party: "bride" } }))).toBe("Оваа улога е веќе зафатена.");
    expect(validateStep(8, state({ ...org1, orgParty: "bride", organizer2: { ...second, party: "groom" } }))).toBeNull();
  });

  it("wizardOrganizers builds the request: phone only when given, role only for weddings", () => {
    const second = { ...emptyOrganizerDraft(), fullName: " Петар ", email: "petar@example.com", phone: "070", party: "groom" as const, username: "petar", password: "another-strong-pw" };
    expect(wizardOrganizers(state({ ...org1, type: "wedding", orgParty: "bride", organizer2: second }))).toEqual([
      { full_name: "Ана Петрова", email: "ana@example.com", party: "bride", username: "ana-petar", password: "a-strong-password" },
      { full_name: "Петар", email: "petar@example.com", phone: "070", party: "groom", username: "petar", password: "another-strong-pw" },
    ]);
    expect(wizardOrganizers(state({ ...org1, type: "birthday", orgParty: "bride" }))).toEqual([
      { full_name: "Ана Петрова", email: "ana@example.com", username: "ana-petar", password: "a-strong-password" },
    ]);
  });

  it("step 9 requires a working email and phone (A21), reusing parseCoupleContacts' messages", () => {
    expect(validateStep(9, state())).toBe("Внесете email на парот.");
    expect(validateStep(9, state({ contactEmail: "couple@example.com" }))).toBe("Внесете телефон на парот.");
    expect(
      validateStep(9, state({ contactEmail: "couple@example.com", contactPhone: "070 123 456" })),
    ).toBeNull();
  });

  it("WIZARD_STEP_COUNT is 10", () => {
    expect(WIZARD_STEP_COUNT).toBe(10);
  });
});

describe("wizardWho", () => {
  it("is the couple for weddings, the organizers for everything else", () => {
    expect(wizardWho("wedding")).toBe("младенците");
    expect(wizardWho("birthday")).toBe("организаторите");
    expect(wizardWho(null)).toBe("организаторите");
  });
});

describe("wizardStepTitles", () => {
  it("returns WIZARD_STEP_COUNT [title, subtitle] pairs", () => {
    const titles = wizardStepTitles("wedding");
    expect(titles).toHaveLength(WIZARD_STEP_COUNT);
    for (const t of titles) expect(t).toHaveLength(2);
  });

  it("wording the name/credentials/contact steps around 'the couple' for weddings", () => {
    const [, , nameStep, , , , , , credentialsStep, contactStep] = wizardStepTitles("wedding");
    expect(nameStep[0]).toBe("Кои се младенците?");
    expect(credentialsStep[0]).toBe("Организатор");
    expect(contactStep[1]).toContain("младенците");
  });

  it("wording those same steps around 'the organizers' for non-wedding types", () => {
    const [, , nameStep, , , , , , credentialsStep, contactStep] = wizardStepTitles("birthday");
    expect(nameStep[0]).toBe("Како се вика прославата?");
    expect(credentialsStep[0]).toBe("Организатор");
    expect(contactStep[1]).toContain("организаторите");
  });
});
