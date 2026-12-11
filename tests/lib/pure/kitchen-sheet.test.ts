import { describe, it, expect } from "vitest";
import { stripAllergyNames, toMenuSubmission, type AllergyNoteGuestGroup } from "@/lib/menu-numbers";

// The kitchen sheet's allergies are no longer regrouped per guest: the
// restaurant gets no guest list by name (0210). What is stored for the venue
// carries the notes only; the per-table lines come from the seat function
// (tests/lib/pure/kitchen-tables.test.ts).

const named: AllergyNoteGuestGroup[] = [
  { menuId: "a", menuName: "Месо", notes: [{ guestId: "g1", guestName: "Ана", text: "ореви" }, { guestId: "g2", guestName: "Бојан", text: "млеко" }] },
  { menuId: "b", menuName: "Посно", notes: [{ guestId: "g3", guestName: "Вера", text: "глутен" }] },
];

describe("stripAllergyNames", () => {
  it("keeps the menu and the text of each note and nothing that says who wrote it", () => {
    const out = stripAllergyNames(named);
    expect(out).toEqual([
      { menuId: "a", menuName: "Месо", notes: [{ text: "ореви" }, { text: "млеко" }] },
      { menuId: "b", menuName: "Посно", notes: [{ text: "глутен" }] },
    ]);
    const json = JSON.stringify(out);
    for (const secret of ["Ана", "Бојан", "Вера", "g1", "g2", "g3", "guestName", "guestId"]) expect(json).not.toContain(secret);
  });

  it("leaves nothing to strip when there are no notes", () => {
    expect(stripAllergyNames([])).toEqual([]);
  });
});

describe("a stored submission read for the venue", () => {
  it("never carries names, even from a row written before 0210", () => {
    const sub = toMenuSubmission({
      id: "s1", sent_at: "2030-05-18T08:00:00Z", sent_by: "Младенците", counts: { a: 2 }, menu_titles: { a: "Месо" }, total: 2,
      seen_at: null, seen_by: null, source: "auto", unanswered: 0, allergy_summary: null, allergy_notes: named,
    });
    expect(JSON.stringify(sub.allergyNotes)).not.toContain("Ана");
  });

  it("reads a row without allergy_notes (staff cannot select the column) as no notes", () => {
    const sub = toMenuSubmission({
      id: "s1", sent_at: "2030-05-18T08:00:00Z", sent_by: "Младенците", counts: { a: 2 }, menu_titles: { a: "Месо" }, total: 2,
      seen_at: null, seen_by: null, source: "couple", unanswered: null, allergy_summary: "2 без ореви",
    });
    expect(sub.allergyNotes).toBeNull();
    expect(sub.allergySummary).toBe("2 без ореви");
  });
});
