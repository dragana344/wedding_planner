import { describe, it, expect } from "vitest";
import { invitationForGuest, inviteeForClient, placesOf, programFor, type ProgramItem } from "@/lib/couple/invitation-program";

const item = (title: string, audience: ProgramItem["audience"], place?: { location: string; address: string }): ProgramItem => ({
  time: null,
  title,
  location: place?.location ?? null,
  address: place?.address ?? null,
  map_url: null,
  audience,
});

const agenda: ProgramItem[] = [
  item("Подготовки", "all_day", { location: "Куќа на невестата", address: "Тајна улица 1" }),
  item("Венчавка", "all_day", { location: "Црква", address: "Радовиш" }),
  item("Вечера", "restaurant", { location: "Ресторан", address: "Главна 5" }),
];
const invitation = { couple_names: "А и Б", agenda, locations: placesOf(agenda) };

describe("programFor / invitationForGuest (D4)", () => {
  it("all_day guest sees every item and every address", () => {
    const view = invitationForGuest(invitation, "all_day");
    expect(view.agenda.map((i) => i.title)).toEqual(["Подготовки", "Венчавка", "Вечера"]);
    expect(view.locations.map((l) => l.label)).toEqual(["Куќа на невестата", "Црква", "Ресторан"]);
  });

  it("restaurant_only guest sees only restaurant items and no hidden address", () => {
    const view = invitationForGuest(invitation, "restaurant_only");
    expect(view.agenda.map((i) => i.title)).toEqual(["Вечера"]);
    expect(view.locations).toEqual([{ label: "Ресторан", address: "Главна 5", map_url: null }]);
    const json = JSON.stringify(view);
    expect(json).not.toContain("Тајна улица");
    expect(json).not.toContain("Радовиш");
    expect(json).not.toContain("Подготовки");
  });

  it("shared link (no guest) behaves like restaurant_only", () => {
    for (const none of [null, undefined]) {
      const view = invitationForGuest(invitation, none);
      expect(view.agenda.map((i) => i.title)).toEqual(["Вечера"]);
      expect(JSON.stringify(view)).not.toContain("Тајна улица");
    }
  });

  it("an unknown audience is never shown to a restricted viewer", () => {
    const odd = { ...item("X", "restaurant"), audience: "other" } as unknown as ProgramItem;
    expect(programFor([odd], null)).toEqual([]);
  });

  it("does not mutate the loaded invitation", () => {
    invitationForGuest(invitation, null);
    expect(invitation.agenda).toHaveLength(3);
  });
});

describe("what reaches the browser (D4)", () => {
  it("invitationForGuest strips audience from every item", () => {
    for (const a of ["all_day", "restaurant_only", null] as const) {
      const view = invitationForGuest(invitation, a);
      expect(JSON.stringify(view)).not.toContain("audience");
      expect(JSON.stringify(view)).not.toContain("attendance");
    }
  });

  it("inviteeForClient drops attendance and keeps the rest", () => {
    const out = inviteeForClient({ fullName: "Ана", attendance: "restaurant_only" as const });
    expect(out).toEqual({ fullName: "Ана" });
    expect("attendance" in out).toBe(false);
  });
});
