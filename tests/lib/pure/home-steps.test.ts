import { describe, it, expect } from "vitest";
import { buildHomeSteps, type HomeStepsInput } from "@/lib/couple/home-steps";

const empty: HomeStepsInput = {
  agendaCount: 0,
  hasMenu: false,
  hasInvitation: false,
  guestTotal: 0,
  confirmedPeople: 0,
  rooms: [{ id: "r1", name: "Сала" }],
  confirmedRoomIds: [],
  budgetEstimated: 0,
  checklist: { total: 0, open: 0 },
  photoCount: 0,
  greetingCount: 0,
  lockedFeatures: [],
};

describe("buildHomeSteps", () => {
  it("lists ten steps for one room, numbered like the sidebar", () => {
    const { steps } = buildHomeSteps(empty);
    expect(steps.map((s) => `${s.n} ${s.title}`)).toEqual([
      "1 Агенда", "2 Мени", "3 Покана", "4 Гости", "5 Распоред",
      "6 Буџет", "7 Чеклиста", "8 Албум", "9 Честитки", "10 Преземи сè",
    ]);
  });

  it("counts only the couple's own steps towards the progress", () => {
    const r = buildHomeSteps(empty);
    expect(r.countedTotal).toBe(7);
    expect(r.doneCount).toBe(0);
    expect(r.percent).toBe(0);
    expect(r.steps.filter((s) => s.done === null).map((s) => s.key)).toEqual(["album", "greetings", "download"]);
  });

  it("ticks steps from the event's data", () => {
    const r = buildHomeSteps({
      ...empty,
      agendaCount: 1,
      hasMenu: true,
      guestTotal: 4,
      confirmedPeople: 2,
      confirmedRoomIds: ["r1"],
      checklist: { total: 8, open: 8 },
      photoCount: 1,
    });
    expect(r.doneCount).toBe(4);
    expect(r.percent).toBe(57);
    expect(r.steps.find((s) => s.key === "guests")?.status).toBe("4 гости на листата, 2 потврдени");
    expect(r.steps.find((s) => s.key === "checklist")?.done).toBe(false);
    expect(r.steps.find((s) => s.key === "album")?.status).toBe("1 фотографија");
  });

  it("has no seating step for a mini-event and leaves locked steps out of the progress", () => {
    const r = buildHomeSteps({ ...empty, rooms: [], lockedFeatures: ["budget"] });
    expect(r.steps.some((s) => s.key.startsWith("seating"))).toBe(false);
    expect(r.steps.length).toBe(9);
    expect(r.steps.find((s) => s.key === "budget")?.locked).toBe(true);
    expect(r.countedTotal).toBe(5);
  });
});
