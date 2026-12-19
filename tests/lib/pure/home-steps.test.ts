import { describe, it, expect } from "vitest";
import { buildHomeSteps, seatingStepHref, type HomeStepsInput } from "@/lib/couple/home-steps";

const empty: HomeStepsInput = {
  agendaCount: 0,
  hasInvitation: false,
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
  it("lists the nine steps of the design, in order", () => {
    const { steps } = buildHomeSteps(empty);
    expect(steps.map((s) => `${s.n} ${s.title}`)).toEqual([
      "1 Креирање на агенда",
      "2 Креирање на покана",
      "3 Внесување гости и следење на потврдите",
      "4 Гости по маси, седишта и испраќање покани",
      "5 Потсетник за потврда на присуство",
      "6 Видео-честитки од гостите",
      "7 Фотографии од гостите",
      "8 Чеклиста за подготовките",
      "9 Активирање на дополнителни пакети",
    ]);
  });

  it("counts only the couple's own steps towards the progress", () => {
    const r = buildHomeSteps(empty);
    expect(r.countedTotal).toBe(6);
    expect(r.doneCount).toBe(0);
    expect(r.steps.filter((s) => s.done === null).map((s) => s.key)).toEqual(["greetings", "album", "packages"]);
  });

  it("ticks steps from the event's data", () => {
    const r = buildHomeSteps({
      ...empty,
      agendaCount: 1,
      guestTotal: 4,
      invitationsSent: 4,
      confirmedPeople: 2,
      pendingGuests: 1,
      confirmedRoomIds: ["r1"],
      reminderSet: true,
      checklist: { total: 8, open: 8 },
    });
    expect(r.steps.filter((s) => s.done).map((s) => s.n)).toEqual([1, 3, 4, 5]);
    expect(r.percent).toBe(67);
    expect(r.steps[2].status).toBe("2 потврдени, 1 без одговор");
  });

  it("needs the seating confirmed and every invitation sent for step 4", () => {
    const sentOnly = buildHomeSteps({ ...empty, guestTotal: 2, invitationsSent: 2 });
    expect(sentOnly.steps[3].done).toBe(false);
    expect(sentOnly.steps[3].status).toBe("Пратени покани: 2 од 2, распоредот не е потврден");
  });

  it("sends a mini-event's step 4 to the invitations on Гости", () => {
    const r = buildHomeSteps({ ...empty, rooms: [], lockedFeatures: ["reminders"] });
    expect(r.steps[3].href).toBe("/couple/guests#invites");
    expect(r.steps[4].locked).toBe(true);
    expect(r.countedTotal).toBe(5);
  });
});

describe("buildHomeSteps: a package without personal links", () => {
  it("does not hold step 4 open for invitations that cannot be sent", () => {
    const r = buildHomeSteps({ ...empty, guestTotal: 3, confirmedRoomIds: ["r1"], lockedFeatures: ["personal_invite_links"] });
    expect(r.steps[3].done).toBe(true);
    expect(r.steps[3].status).toBe("распоредот е потврден");
  });
});

describe("seatingStepHref", () => {
  it("opens the first room still to confirm", () => {
    expect(seatingStepHref([{ id: "a" }, { id: "b" }], ["a"])).toBe("/couple/seating/b");
    expect(seatingStepHref([{ id: "a" }], ["a"])).toBe("/couple/seating/a");
  });
});

describe("buildHomeSteps: step 6 counts video greetings", () => {
  it("words the status as video greetings", () => {
    const { steps } = buildHomeSteps({ ...empty, greetingCount: 2 });
    expect(steps.find((s) => s.n === 6)!.status).toBe("2 видео-честитки");
    expect(steps.find((s) => s.n === 6)!.done).toBeNull();
  });
});
