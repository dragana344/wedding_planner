import { describe, it, expect } from "vitest";
import {
  exportFilterLabel,
  exportFilterOptions,
  exportFilterValue,
  groupNames,
  matchesGroup,
  NO_GROUP,
  matchesExportFilter,
  matchesOrigin,
  matchesSeat,
  parseExportFilter,
  seatSummary,
  selectGuests,
  tableLabels,
  type GuestSeatMap,
} from "@/lib/couple/guest-filters";
import type { Guest } from "@/lib/couple/guests";

function guest(over: Partial<Guest>): Guest {
  return {
    id: "g",
    event_id: "e",
    full_name: "Гост",
    phone: null,
    party_size: 1,
    rsvp_status: "pending",
    notes: null,
    side: "bride",
    invite_token: "tok",
    email: null,
    children_count: 0,
    menu_counts: {},
    allergies: null,
    rsvp_comment: null,
    invitation_sent_at: null,
    invitation_channel: null,
    ...over,
  };
}

const list = [
  guest({ id: "a", full_name: "А", rsvp_status: "confirmed", side: "bride", added_manually: true }),
  guest({ id: "b", full_name: "Б", rsvp_status: "declined", side: "groom" }),
  guest({ id: "c", full_name: "В", rsvp_status: "later", side: "groom", added_manually: true }),
  guest({ id: "d", full_name: "Г", rsvp_status: "pending", side: "bride" }),
  guest({ id: "e", full_name: "Д", rsvp_status: "invited", side: null }),
];
const seats: GuestSeatMap = {
  a: [{ table: "Маса 2", seat: 1 }],
  b: [{ table: "Маса 10", seat: 4 }],
  d: [{ table: "Маса 2", seat: 3 }, { table: "Маса 3", seat: 1 }],
};
const names = (gs: Guest[]) => gs.map((g) => g.full_name);

describe("origin filter", () => {
  it("separates hand-added from digital guests; a missing flag is digital", () => {
    expect(list.filter((g) => matchesOrigin(g, "manual")).map((g) => g.id)).toEqual(["a", "c"]);
    expect(list.filter((g) => matchesOrigin(g, "digital")).map((g) => g.id)).toEqual(["b", "d", "e"]);
    expect(list.filter((g) => matchesOrigin(g, "")).length).toBe(5);
  });
});

describe("seat filter", () => {
  it("any table, no table, or one table by label", () => {
    expect(list.filter((g) => matchesSeat(seats[g.id], "seated")).map((g) => g.id)).toEqual(["a", "b", "d"]);
    expect(list.filter((g) => matchesSeat(seats[g.id], "unseated")).map((g) => g.id)).toEqual(["c", "e"]);
    expect(list.filter((g) => matchesSeat(seats[g.id], "table:Маса 2")).map((g) => g.id)).toEqual(["a", "d"]);
    expect(list.filter((g) => matchesSeat(seats[g.id], "table:Маса 3")).map((g) => g.id)).toEqual(["d"]);
  });

  it("lists the tables in natural order and summarizes a guest's seats", () => {
    expect(tableLabels(seats)).toEqual(["Маса 2", "Маса 3", "Маса 10"]);
    expect(seatSummary(seats.d)).toEqual({ table: "Маса 2, Маса 3", seat: "3, 1" });
    expect(seatSummary(undefined)).toEqual({ table: "", seat: "" });
    expect(seatSummary([{ table: "Млади", seat: null }])).toEqual({ table: "Млади", seat: "" });
  });
});

describe("export filter", () => {
  it("parses every choice, defaults to all, and rejects the rest", () => {
    expect(parseExportFilter(null)).toEqual({ kind: "all" });
    expect(parseExportFilter("")).toEqual({ kind: "all" });
    expect(parseExportFilter("confirmed")).toEqual({ kind: "confirmed" });
    expect(parseExportFilter("side:groom")).toEqual({ kind: "side", side: "groom" });
    expect(parseExportFilter("table:Маса 2")).toEqual({ kind: "table", table: "Маса 2" });
    expect(parseExportFilter("table:")).toBeNull();
    expect(parseExportFilter("side:other")).toBeNull();
    expect(parseExportFilter("everyone")).toBeNull();
  });

  it("round-trips through its query value", () => {
    for (const v of ["all", "confirmed", "waiting", "declined", "manual", "side:bride", "side:groom", "side:shared", "group:Роднини", "table:Маса 2"]) {
      expect(exportFilterValue(parseExportFilter(v)!)).toBe(v);
    }
  });

  it("selects: all, confirmed, waiting (pending + invited + later), declined, manual, side, table", () => {
    const pick = (v: string) => names(selectGuests(list, seats, parseExportFilter(v)!));
    expect(pick("all")).toEqual(["А", "Б", "В", "Г", "Д"]);
    expect(pick("confirmed")).toEqual(["А"]);
    expect(pick("waiting")).toEqual(["В", "Г", "Д"]);
    expect(pick("declined")).toEqual(["Б"]);
    expect(pick("manual")).toEqual(["А", "В"]);
    expect(pick("side:groom")).toEqual(["Б", "В"]);
    expect(pick("table:Маса 2")).toEqual(["А", "Г"]);
  });

  it("selectGuests applies only the chosen filter, to every guest", () => {
    expect(names(selectGuests(list, seats, { kind: "all" }))).toEqual(["А", "Б", "В", "Г", "Д"]);
    expect(names(selectGuests(list, seats, { kind: "manual" }))).toEqual(["А", "В"]);
    expect(names(selectGuests(list, seats, { kind: "table", table: "Маса 2" }))).toEqual(["А", "Г"]);
  });

  it("builds the choices: sides only for a wedding, one per table", () => {
    const values = (o: { isWedding: boolean }) => exportFilterOptions(seats, o).map((x) => x.value);
    expect(values({ isWedding: true })).toEqual([
      "all", "confirmed", "waiting", "declined", "manual", "side:bride", "side:groom", "side:shared", "table:Маса 2", "table:Маса 3", "table:Маса 10",
    ]);
    expect(values({ isWedding: false })).not.toContain("side:bride");
    expect(exportFilterLabel({ kind: "table", table: "Маса 2" })).toBe("Маса: Маса 2");
    expect(exportFilterLabel({ kind: "manual" })).toBe("Само рачно додадени");
  });
});

describe("shared side and group filters", () => {
  it("parses side:shared and group:<name> (at most 60 characters)", () => {
    expect(parseExportFilter("side:shared")).toEqual({ kind: "side", side: "shared" });
    expect(parseExportFilter("group:Роднини")).toEqual({ kind: "group", group: "Роднини" });
    expect(parseExportFilter("group:")).toBeNull();
    expect(parseExportFilter(`group:${"а".repeat(61)}`)).toBeNull();
    expect(parseExportFilter(`group:${"а".repeat(60)}`)).not.toBeNull();
    expect(exportFilterValue({ kind: "group", group: "Роднини" })).toBe("group:Роднини");
    expect(exportFilterLabel({ kind: "group", group: "Роднини" })).toBe("Група: Роднини");
    expect(exportFilterLabel({ kind: "side", side: "shared" })).toBe("Заедничка страна");
  });

  it("matches by side and by exact group name", () => {
    const g = guest({ side: "shared", group_name: "Роднини" });
    expect(matchesExportFilter(g, undefined, { kind: "side", side: "shared" })).toBe(true);
    expect(matchesExportFilter(g, undefined, { kind: "side", side: "bride" })).toBe(false);
    expect(matchesExportFilter(g, undefined, { kind: "group", group: "Роднини" })).toBe(true);
    expect(matchesExportFilter(g, undefined, { kind: "group", group: "роднини" })).toBe(false);
    expect(matchesExportFilter(guest({ group_name: null }), undefined, { kind: "group", group: "Роднини" })).toBe(false);
  });

  it("lists distinct groups in natural order and filters them for the list", () => {
    const gs = [guest({ group_name: "Група 10" }), guest({ group_name: "Група 2" }), guest({ group_name: "Група 2" }), guest({ group_name: "" }), guest({ group_name: null }), guest({})];
    expect(groupNames(gs)).toEqual(["Група 2", "Група 10"]);
    expect(matchesGroup(gs[0], "")).toBe(true);
    expect(matchesGroup(gs[0], NO_GROUP)).toBe(false);
    // A group literally named "none" is an ordinary group.
    expect(matchesGroup({ group_name: "none" }, "none")).toBe(true);
    expect(matchesGroup(gs[4], NO_GROUP)).toBe(true);
    expect(matchesGroup(gs[3], NO_GROUP)).toBe(true);
    expect(matchesGroup(gs[1], "Група 2")).toBe(true);
    expect(matchesGroup(gs[0], "Група 2")).toBe(false);
  });

  it("adds one 'Група: …' choice per group to the options", () => {
    const o = exportFilterOptions({}, { isWedding: true, groups: ["Б", "А", "А"] });
    expect(o.slice(-2)).toEqual([{ value: "group:А", label: "Група: А" }, { value: "group:Б", label: "Група: Б" }]);
    expect(o.find((x) => x.value === "side:shared")?.label).toBe("Заедничка страна");
  });
});
