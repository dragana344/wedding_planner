import { describe, it, expect } from "vitest";
import {
  buildKitchenTables,
  mismatchText,
  mixedGroupText,
  noChoiceText,
  partyText,
  seatingNoticeText,
  seatsSummary,
  allergyHeadText, allergyPlaces, allergyPlacesText,
  type KitchenRoomInput,
  type KitchenSent,
  type KitchenSeatRow,
} from "@/lib/kitchen-tables";

const seat = (over: Partial<KitchenSeatRow> & Pick<KitchenSeatRow, "elementId" | "seatNumber">): KitchenSeatRow => ({
  roomId: "r1", status: "menu", menuTemplateId: "m1", menuName: "Месо", partyGroup: null, partyMenus: null, allergyNote: null, ...over,
});

const room = (over: Partial<KitchenRoomInput> = {}): KitchenRoomInput => ({
  roomId: "r1", roomName: "Голема сала",
  tables: [{ elementId: "t1", number: 1 }, { elementId: "t2", number: 2 }, { elementId: "t3", number: 3 }],
  ...over,
});

describe("buildKitchenTables", () => {
  it("groups seats by table in plan order with per-table menu totals, seats sorted", () => {
    const view = buildKitchenTables(
      [room()],
      [
        seat({ elementId: "t2", seatNumber: 2, menuName: "Посно" }),
        seat({ elementId: "t2", seatNumber: 1 }),
        seat({ elementId: "t1", seatNumber: 1 }),
        seat({ elementId: "t1", seatNumber: 2, status: "no_meal", menuName: null, menuTemplateId: null }),
      ],
      null,
    );
    expect(view.isEmpty).toBe(false);
    expect(view.tables.map((t) => t.title)).toEqual(["Маса 1", "Маса 2"]);
    expect(view.emptyTables).toBe(1);
    const t1 = view.tables[0];
    expect(t1.seatCount).toBe(2);
    expect(t1.seats).toEqual([
      { seatNumber: 1, label: "Месо", status: "menu" },
      { seatNumber: 2, label: "Деца без оброк", status: "no_meal" },
    ]);
    expect(t1.menus).toEqual([{ name: "Месо", count: 1 }]);
    expect(t1.noMeal).toBe(1);
    expect(view.tables[1].seats.map((s) => s.seatNumber)).toEqual([1, 2]);
    expect(view.totals.seats).toBe(4);
    expect(view.totals.menus).toEqual([{ name: "Месо", count: 2 }, { name: "Посно", count: 1 }]);
  });

  it("labels the not-certain seats and keeps them out of the menu totals", () => {
    const view = buildKitchenTables(
      [room()],
      [
        seat({ elementId: "t1", seatNumber: 1, status: "no_choice", menuName: null, menuTemplateId: null }),
        seat({ elementId: "t1", seatNumber: 2, status: "manual", menuName: null, menuTemplateId: null }),
        seat({
          elementId: "t1", seatNumber: 3, status: "mixed", menuName: null, menuTemplateId: null, partyGroup: 4,
          partyMenus: [{ menuTemplateId: "m1", menuName: "Месо", count: 2, noMeal: false }, { menuTemplateId: "m2", menuName: "Вегетаријанско", count: 1, noMeal: false }],
        }),
      ],
      null,
    );
    const [t] = view.tables;
    // Seats without a menu (no answer, or added by hand) are not listed, only counted in one number.
    expect(t.seats.map((s) => s.label)).toEqual(["Мешано (група 4)"]);
    expect(t.seatCount).toBe(3);
    expect(t.menus).toEqual([]);
    expect(t.noChoice).toBe(2);
    expect(seatsSummary(t)).toBe("2 места без избрано мени");
    expect(t.mixedGroups).toEqual([{ group: 4, size: 3, text: "1× Вегетаријанско + 2× Месо", seatsHere: 1 }]);
    expect(mixedGroupText(t.mixedGroups[0])).toBe("група од 3: 1× Вегетаријанско + 2× Месо");
  });

  it("counts a mixed party once in the grand totals even when it sits at two tables", () => {
    const partyMenus = [{ menuTemplateId: "m1", menuName: "Месо", count: 1, noMeal: false }, { menuTemplateId: "m2", menuName: "Посно", count: 1, noMeal: false }];
    const view = buildKitchenTables(
      [room()],
      [
        seat({ elementId: "t1", seatNumber: 1, status: "mixed", partyGroup: 1, partyMenus }),
        seat({ elementId: "t2", seatNumber: 1, status: "mixed", partyGroup: 1, partyMenus }),
      ],
      null,
    );
    expect(view.totals.mixedGroups).toHaveLength(1);
    expect(view.tables).toHaveLength(2);
  });

  it("a seat without a menu is only counted, never listed, and nothing tells a declined guest from one who has not answered", () => {
    const view = buildKitchenTables(
      [room()],
      [seat({ elementId: "t1", seatNumber: 1 }), seat({ elementId: "t1", seatNumber: 2, status: "no_choice", menuName: null, menuTemplateId: null })],
      null,
    );
    expect(view.tables[0].seatCount).toBe(2);
    expect(view.tables[0].noChoice).toBe(1);
    expect(view.tables[0].seats).toHaveLength(1);
    expect(view.totals.noChoice).toBe(1);
    expect(view.totals.seats).toBe(2);
    expect(JSON.stringify(view)).not.toMatch(/declined|Одбиена|одбиен/);
    expect(noChoiceText(1)).toBe("1 место без избрано мени");
    expect(noChoiceText(3)).toBe("3 места без избрано мени");
  });

  it("lists the allergies per table without any name, merged case-insensitively with a count", () => {
    const view = buildKitchenTables(
      [room()],
      [
        seat({ elementId: "t1", seatNumber: 1, allergyNote: "Без глутен" }),
        seat({ elementId: "t1", seatNumber: 2, allergyNote: "без глутен " }),
        seat({ elementId: "t1", seatNumber: 3, allergyNote: "ореви" }),
        seat({ elementId: "t2", seatNumber: 1, allergyNote: "  " }),
      ],
      null,
      [{ text: "Без глутен", total: 2, unseated: 0 }, { text: "ореви", total: 1, unseated: 0 }],
    );
    expect(view.tables[0].allergies).toEqual([{ text: "Без глутен", count: 2 }, { text: "ореви", count: 1 }]);
    expect(view.tables[1].allergies).toEqual([]);
    expect(view.totals.allergies).toEqual([{ text: "Без глутен", count: 2 }, { text: "ореви", count: 1 }]);
  });

  it("is empty when there are no tables or nobody is seated, with the plain message available", () => {
    expect(buildKitchenTables([], [], null).isEmpty).toBe(true);
    expect(buildKitchenTables([room({ tables: [] })], [], null).isEmpty).toBe(true);
    const noSeats = buildKitchenTables([room()], [], null);
    expect(noSeats.isEmpty).toBe(true);
    expect(noSeats.emptyTables).toBe(3);
  });

  it("never reports an unconfirmed-seating state: the data is simply shown", () => {
    const view = buildKitchenTables([room()], [seat({ elementId: "t1", seatNumber: 1 })], null);
    expect(view.tables).toHaveLength(1);
    expect("unconfirmedRooms" in view).toBe(false);
  });

  it("shows orphan seats (a table the plan no longer has) even when no known table has seats, with unique keys-worth of lines", () => {
    const view = buildKitchenTables([room({ tables: [] })], [seat({ elementId: "gone", seatNumber: 1 }), seat({ roomId: "r9", elementId: "gone2", seatNumber: 1 })], null);
    expect(view.isEmpty).toBe(false);
    expect(view.tables).toHaveLength(1);
    expect(view.tables[0].title).toBe("Непозната маса");
    expect(view.tables[0].seatCount).toBe(2);
  });

  it("takes the allergy totals from every confirmed guest and names the unseated ones apart", () => {
    const view = buildKitchenTables(
      [room()],
      [seat({ elementId: "t1", seatNumber: 1, allergyNote: "ореви" })],
      null,
      [{ text: "ореви", total: 2, unseated: 1 }, { text: "млеко", total: 1, unseated: 1 }],
    );
    expect(view.tables[0].allergies).toEqual([{ text: "ореви", count: 1 }]);
    expect(view.totals.allergies).toEqual([{ text: "млеко", count: 1 }, { text: "ореви", count: 2 }]);
    expect(view.totals.unseatedAllergies).toEqual([{ text: "млеко", count: 1 }, { text: "ореви", count: 1 }]);
    // The one list: each allergy once, with its tables and the unseated part.
    const list = allergyPlaces(view);
    expect(list.map(allergyHeadText)).toEqual(["млеко — 1 пријава", "ореви — 2 пријави"]);
    expect(list.map(allergyPlacesText)).toEqual(["без распоредено место: 1", "Маса 1: 1 · без распоредено место: 1"]);
    expect(allergyPlaces(buildKitchenTables([room()], [], null))).toEqual([]);
    // One invitation at two tables: listed at both, still one report, and said so.
    const split = buildKitchenTables(
      [room()],
      [seat({ elementId: "t1", seatNumber: 1, allergyNote: "ореви" }), seat({ elementId: "t2", seatNumber: 1, allergyNote: "ореви" })],
      null,
      [{ text: "ореви", total: 1, unseated: 0 }],
    );
    const [only] = allergyPlaces(split);
    expect(allergyHeadText(only)).toBe("ореви — 1 пријава");
    expect(only.places).toHaveLength(2);
    expect(allergyPlacesText(only)).toMatch(/: 1 · .*: 1 \(иста покана седи на повеќе маси\)$/);
  });

  it("titles tables with their room when the event has several, rooms sorted in Macedonian", () => {
    const view = buildKitchenTables(
      [
        room({ roomId: "r2", roomName: "Ѕвезда", tables: [{ elementId: "x", number: 1 }] }),
        room({ roomId: "r1", roomName: "Балкон", tables: [{ elementId: "x", number: 1 }] }),
      ],
      [seat({ roomId: "r2", elementId: "x", seatNumber: 1 }), seat({ roomId: "r1", elementId: "x", seatNumber: 1 })],
      null,
    );
    expect(view.tables.map((t) => t.title)).toEqual(["Маса 1 (Балкон)", "Маса 1 (Ѕвезда)"]);
  });

  it("names a table by its number only, never by the couple's own label; tables ordered by number", () => {
    // The input has no label at all: even a stray one would be ignored.
    const leaky = { elementId: "t4", number: 4, label: "Семејство Петровски" } as unknown as KitchenRoomInput["tables"][number];
    const view = buildKitchenTables(
      [room({ tables: [{ elementId: "t2", number: 2 }, leaky, { elementId: "t1", number: 1 }] })],
      [seat({ elementId: "t4", seatNumber: 1 }), seat({ elementId: "t2", seatNumber: 1 }), seat({ elementId: "t1", seatNumber: 1 })],
      null,
    );
    expect(view.tables.map((t) => t.title)).toEqual(["Маса 1", "Маса 2", "Маса 4"]);
    expect(JSON.stringify(view)).not.toContain("Петровски");
  });

  it("a head table without a number is found by its name, the only case a name is used", () => {
    const view = buildKitchenTables(
      [room({ tables: [{ elementId: "h", number: 0, name: "Главна маса" }, { elementId: "t1", number: 1 }] })],
      [seat({ elementId: "h", seatNumber: 1 }), seat({ elementId: "t1", seatNumber: 1 })],
      null,
    );
    expect(view.tables.map((t) => t.title)).toEqual(["Главна маса", "Маса 1"]);
  });

  describe("against the latest sending", () => {
    const sent = (over: Partial<KitchenSent> = {}): KitchenSent => ({
      menus: [{ id: "m1", name: "Месо", count: 2 }, { id: "m2", name: "Посно", count: 1 }], noMeal: 0, estimated: 0, ...over,
    });
    const seats = [
      seat({ elementId: "t1", seatNumber: 1 }),
      seat({ elementId: "t1", seatNumber: 2 }),
      seat({ elementId: "t1", seatNumber: 3, status: "mixed", menuTemplateId: null, menuName: null, partyGroup: 1, partyMenus: [{ menuTemplateId: "m2", menuName: "Посно", count: 1, noMeal: false }] }),
    ];

    it("shows nothing when the seats add up to what was sent (a mixed party counts by its own menus)", () => {
      const view = buildKitchenTables([room()], seats, sent());
      expect(view.mismatch).toEqual([]);
      expect(view.hasSent).toBe(true);
    });

    it("lists each menu that differs, including no-meal, and says so in text", () => {
      const view = buildKitchenTables([room()], seats, sent({ menus: [{ id: "m1", name: "Месо", count: 5 }, { id: "m2", name: "Посно", count: 1 }], noMeal: 2 }));
      expect(view.mismatch).toEqual([
        { menuId: "m1", name: "Месо", seats: 2, sent: 5 },
        { menuId: null, name: "Деца без оброк", seats: 0, sent: 2 },
      ]);
      expect(mismatchText(view.mismatch)).toContain("Месо — столчиња 2, испратено 5");
    });

    it("matches by menu id: a renamed menu is no mismatch, the sent name is shown when it differs", () => {
      const renamed = buildKitchenTables([room()], seats, sent({ menus: [{ id: "m1", name: "Месо (ново име)", count: 2 }, { id: "m2", name: "Посно", count: 1 }] }));
      expect(renamed.mismatch).toEqual([]);
      const off = buildKitchenTables([room()], seats, sent({ menus: [{ id: "m1", name: "Месо (ново име)", count: 3 }, { id: "m2", name: "Посно", count: 1 }] }));
      expect(off.mismatch).toEqual([{ menuId: "m1", name: "Месо (ново име)", seats: 2, sent: 3 }]);
    });

    it("compares against the REAL sent counts only and states the estimate apart", () => {
      // The sending was 2 real + 1 estimated Месо; the seats hold the 2 real ones.
      const view = buildKitchenTables([room()], seats, sent({ estimated: 1 }));
      expect(view.mismatch).toEqual([]);
      expect(view.sentEstimated).toBe(1);
      const off = buildKitchenTables([room()], seats, sent({ menus: [{ id: "m1", name: "Месо", count: 3 }, { id: "m2", name: "Посно", count: 1 }], estimated: 2 }));
      expect(mismatchText(off.mismatch, off.sentEstimated)).toContain("без проценката (2 лица)");
      expect(mismatchText(off.mismatch, 0)).not.toContain("проценката");
    });

    it("counts a mixed party by its own menus only when all its people have a seat", () => {
      const partyMenus = [{ menuTemplateId: "m1", menuName: "Месо", count: 1, noMeal: false }, { menuTemplateId: "m2", menuName: "Посно", count: 1, noMeal: false }, { menuTemplateId: null, menuName: null, count: 1, noMeal: true }];
      const mixed = (n: number) => seat({ elementId: "t1", seatNumber: n, status: "mixed", menuTemplateId: null, menuName: null, partyGroup: 1, partyMenus });
      const full = buildKitchenTables([room()], [mixed(1), mixed(2), mixed(3)], sent({ menus: [{ id: "m1", name: "Месо", count: 1 }, { id: "m2", name: "Посно", count: 1 }], noMeal: 1 }));
      expect(full.mismatch).toEqual([]);
      const partial = buildKitchenTables([room()], [mixed(1), mixed(2)], sent({ menus: [{ id: "m1", name: "Месо", count: 1 }, { id: "m2", name: "Посно", count: 1 }], noMeal: 1 }));
      expect(partial.mismatch.map((l) => l.name).sort()).toEqual(["Деца без оброк", "Месо", "Посно"].sort());
    });

    it("has no mismatch to show before anything was sent", () => {
      expect(buildKitchenTables([room()], seats, null).mismatch).toEqual([]);
    });
  });

  it("carries no field that could hold a guest identity", () => {
    const view = buildKitchenTables([room()], [seat({ elementId: "t1", seatNumber: 1, allergyNote: "ореви" })], null);
    expect(JSON.stringify(view)).not.toMatch(/guest|full_name|phone|email/i);
  });
});

describe("partyText", () => {
  it("orders the menus by name and names the no-meal children", () => {
    expect(partyText([{ menuTemplateId: "a", menuName: "Месо", count: 2, noMeal: false }, { menuTemplateId: null, menuName: null, count: 1, noMeal: true }, { menuTemplateId: "b", menuName: "Азиско", count: 1, noMeal: false }])).toBe(
      "1× Азиско + 1× Деца без оброк + 2× Месо",
    );
  });
});

describe("seating-not-finished notice", () => {
  const sent = (headcount?: number): KitchenSent => ({ menus: [{ id: "m1", name: "Месо", count: 2 }], noMeal: 0, estimated: 0, headcount });
  const seats = (n: number) => Array.from({ length: n }, (_, i) => seat({ elementId: "t1", seatNumber: i + 1 }));

  it("pure text: less, more, equal and no sending", () => {
    expect(seatingNoticeText(3, 5)).toBe("Распоредот не е завршен: седнати се 3 од 5 лица.");
    expect(seatingNoticeText(7, 5)).toBe("Седнати се повеќе лица (7) отколку испратените (5).");
    expect(seatingNoticeText(5, 5)).toBeNull();
    expect(seatingNoticeText(3, null)).toBeNull();
  });

  it("view: compares every occupied seat with the sending's headcount (estimate included), exposes both", () => {
    const less = buildKitchenTables([room()], seats(3), sent(5));
    expect(less.sentHeadcount).toBe(5);
    expect(less.seatingNotice).toBe("Распоредот не е завршен: седнати се 3 од 5 лица.");
    expect(buildKitchenTables([room()], seats(7), sent(5)).seatingNotice).toBe("Седнати се повеќе лица (7) отколку испратените (5).");
    expect(buildKitchenTables([room()], seats(5), sent(5)).seatingNotice).toBeNull();
  });

  it("view: seats without a menu (no choice, manual) still count as seated; no sending or nobody seated gives no notice", () => {
    const rows = [seat({ elementId: "t1", seatNumber: 1, status: "no_choice", menuTemplateId: null, menuName: null }), seat({ elementId: "t1", seatNumber: 2, status: "manual", menuTemplateId: null, menuName: null })];
    expect(buildKitchenTables([room()], rows, sent(2)).seatingNotice).toBeNull();
    expect(buildKitchenTables([room()], seats(3), null).seatingNotice).toBeNull();
    expect(buildKitchenTables([room()], seats(3), null).sentHeadcount).toBeNull();
    expect(buildKitchenTables([room()], seats(3), sent()).seatingNotice).toBeNull();
    const none = buildKitchenTables([room()], [], sent(5));
    expect(none.isEmpty).toBe(true);
    expect(none.seatingNotice).toBeNull();
  });
});
