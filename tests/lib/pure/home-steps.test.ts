import { describe, it, expect } from "vitest";
import { buildHomeSteps, seatingStepHref, type HomeStepsInput } from "@/lib/couple/home-steps";

const empty: HomeStepsInput = {
  agendaCount: 0,
  hasInvitation: false,
  isWedding: true,
  coOrganizerCount: 0,
  guestTotal: 0,
  invitationsSent: 0,
  confirmedPeople: 0,
  pendingGuests: 0,
  rooms: [{ id: "r1", name: "Сала" }],
  confirmedRoomIds: [],
  reminderSet: false,
  checklist: { total: 0, open: 0 },
  photoCount: 0,
  greetingCount: 0,
  lockedFeatures: [],
};

describe("buildHomeSteps", () => {
  it("lists the ten steps of the design, in order", () => {
    const { steps } = buildHomeSteps(empty);
    expect(steps.map((s) => `${s.n} ${s.title}`)).toEqual([
      "1 Креирање на агенда",
      "2 Креирање на покана",
      "3 Додавање ко-организатори",
      "4 Гости по маси, седишта и испраќање покани",
      "5 Потсетник за потврда на присуство",
      "6 Следење на потврдите и евиденција на гостите",
      "7 Видео-честитки од гостите",
      "8 Фотографии од гостите",
      "9 Дигитален детален планер",
      "10 Активирање на дополнителни пакети",
    ]);
  });

  it("counts only the couple's own steps towards the progress", () => {
    const r = buildHomeSteps(empty);
    expect(r.countedTotal).toBe(7);
    expect(r.doneCount).toBe(0);
    expect(r.steps.filter((s) => s.done === null).map((s) => s.key)).toEqual(["greetings", "album", "packages"]);
  });

  it("ticks steps from the event's data", () => {
    const r = buildHomeSteps({
      ...empty,
      agendaCount: 1,
      coOrganizerCount: 2,
      guestTotal: 4,
      invitationsSent: 4,
      confirmedPeople: 2,
      pendingGuests: 1,
      confirmedRoomIds: ["r1"],
      reminderSet: true,
      checklist: { total: 8, open: 8 },
    });
    expect(r.steps.filter((s) => s.done).map((s) => s.n)).toEqual([1, 3, 4, 5, 6]);
    expect(r.percent).toBe(71);
    expect(r.steps[5].status).toBe("2 потврдени, 1 без одговор");
  });

  it("needs the seating confirmed and every invitation sent for step 4", () => {
    const sentOnly = buildHomeSteps({ ...empty, guestTotal: 2, invitationsSent: 2 });
    expect(sentOnly.steps[3].done).toBe(false);
    expect(sentOnly.steps[3].status).toBe("Пратени покани: 2 од 2, распоредот не е потврден");
  });

  it("sends a mini-event's step 4 to Гости and leaves co-organizers out for non-weddings", () => {
    const r = buildHomeSteps({ ...empty, rooms: [], isWedding: false, lockedFeatures: ["reminders"] });
    expect(r.steps[3].href).toBe("/couple/guests");
    expect(r.steps[2].done).toBeNull();
    expect(r.steps[4].locked).toBe(true);
    expect(r.countedTotal).toBe(5);
  });
});

describe("seatingStepHref", () => {
  it("opens the first room still to confirm", () => {
    expect(seatingStepHref([{ id: "a" }, { id: "b" }], ["a"])).toBe("/couple/seating/b");
    expect(seatingStepHref([{ id: "a" }], ["a"])).toBe("/couple/seating/a");
  });
});
