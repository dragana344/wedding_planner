import { describe, it, expect } from "vitest";
import { buildPrintGuestGroups } from "@/lib/couple/guest-print";
import type { Guest } from "@/lib/couple/guests";

const base: Guest = {
  id: "g1",
  event_id: "e1",
  full_name: "Ана Петровска",
  phone: "070 111 222",
  party_size: 3,
  rsvp_status: "confirmed",
  notes: null,
  side: "bride",
  invite_token: "secret-token-not-exported-xx",
  email: "ana@example.mk",
  children_count: 1,
  menu_counts: { "m-classic": 2, "m-posno": 1 },
  allergies: "ореви",
  rsvp_comment: null,
  invitation_sent_at: null,
  invitation_channel: null,
};

const menus = [
  { id: "m-classic", name: "Класично" },
  { id: "m-posno", name: "Посно" },
];

describe("buildPrintGuestGroups", () => {
  it("groups a wedding's guests by side and totals each group's people", () => {
    const groom: Guest = { ...base, id: "g2", full_name: "Марко Марковски", side: "groom", party_size: 2, menu_counts: {} };
    const [bride, groomGroup] = buildPrintGuestGroups([base, groom], menus, true);
    expect(bride.label).toBe("Страна на невестата");
    expect(bride.rows.map((r) => r.fullName)).toEqual(["Ана Петровска"]);
    expect(bride.totalPeople).toBe(3);
    expect(groomGroup.label).toBe("Страна на младоженецот");
    expect(groomGroup.totalPeople).toBe(2);
  });

  it("adds an 'Недоделени' group only when someone has no side", () => {
    expect(buildPrintGuestGroups([base], menus, true)).toHaveLength(2);
    const unassigned: Guest = { ...base, id: "g3", side: null };
    const groups = buildPrintGuestGroups([base, unassigned], menus, true);
    expect(groups).toHaveLength(3);
    expect(groups[2].label).toBe("Недоделени");
    expect(groups[2].rows).toHaveLength(1);
  });

  it("is one ungrouped list for a non-wedding event", () => {
    const groups = buildPrintGuestGroups([base], menus, false);
    expect(groups).toHaveLength(1);
    expect(groups[0].label).toBeNull();
    expect(groups[0].rows).toHaveLength(1);
  });

  it("summarises a done guest's menu split, and flags an unfinished one", () => {
    const [group] = buildPrintGuestGroups([base], menus, false);
    expect(group.rows[0].menu).toBe("Класично 2, Посно 1");
    const unfinished: Guest = { ...base, menu_counts: {} };
    expect(buildPrintGuestGroups([unfinished], menus, false)[0].rows[0].menu).toBe("Нема избрано мени");
  });

  it("shows just the one menu's name for a single-menu event, and nothing for a non-confirmed guest", () => {
    const single = buildPrintGuestGroups([base], [menus[0]], false)[0].rows[0];
    expect(single.menu).toBe("Класично");
    const declined: Guest = { ...base, rsvp_status: "declined" };
    expect(buildPrintGuestGroups([declined], menus, false)[0].rows[0].menu).toBe("");
  });

  it("carries phone, children count, status label and allergies through to the row", () => {
    const row = buildPrintGuestGroups([base], [], false)[0].rows[0];
    expect(row.phone).toBe("070 111 222");
    expect(row.childrenCount).toBe(1);
    expect(row.status).toBe("Потврден");
    expect(row.allergies).toBe("ореви");
  });

  it("carries each guest's table, seat and whether they were added by hand", () => {
    const seen = buildPrintGuestGroups([{ ...base, added_manually: true }, { ...base, id: "g2", full_name: "Друг" }], menus, false, { g1: [{ table: "Маса 4", seat: 2 }] });
    expect(seen[0].rows.map((r) => [r.table, r.seat, r.manual])).toEqual([["Маса 4", "2", true], ["", "", false]]);
  });
});

describe("restaurant-only mark (D4)", () => {
  it("flags only restaurant_only guests", () => {
    const groups = buildPrintGuestGroups([{ ...base, attendance: "restaurant_only" }, { ...base, id: "g2", full_name: "Друг" }], menus, false);
    expect(groups[0].rows.map((r) => r.restaurantOnly)).toEqual([true, false]);
  });
});

describe("buildPrintGuestGroups: shared side and groups", () => {
  it("adds 'Заедничка' after the two sides only when someone is on it, before 'Недоделени'", () => {
    const shared: Guest = { ...base, id: "g4", side: "shared" };
    const none: Guest = { ...base, id: "g5", side: null };
    const groups = buildPrintGuestGroups([base, shared, none], menus, true);
    expect(groups.map((g) => g.label)).toEqual(["Страна на невестата", "Страна на младоженецот", "Заедничка", "Недоделени"]);
    expect(buildPrintGuestGroups([base, shared], menus, true).map((g) => g.label)).toEqual(["Страна на невестата", "Страна на младоженецот", "Заедничка"]);
  });

  it("never drops a guest, even one with an unknown side", () => {
    const odd = { ...base, id: "g6", side: "weird" } as unknown as Guest;
    const all = [base, { ...base, id: "g2", side: "groom" as const }, { ...base, id: "g4", side: "shared" as const }, { ...base, id: "g5", side: null }, odd];
    const groups = buildPrintGuestGroups(all, menus, true);
    expect(groups.flatMap((g) => g.rows).map((r) => r.id).sort()).toEqual(all.map((g) => g.id).sort());
  });

  it("keeps the same group_name adjacent within a side and exposes it on the row", () => {
    const mk = (id: string, group: string | null): Guest => ({ ...base, id, side: "shared", group_name: group });
    const [, , shared] = buildPrintGuestGroups([mk("a", "Б"), mk("b", null), mk("c", "А"), mk("d", "Б"), base], menus, true);
    expect(shared.rows.map((r) => r.id)).toEqual(["c", "a", "d", "b"]);
    expect(shared.rows.map((r) => r.group)).toEqual(["А", "Б", "Б", null]);
  });
});
