import { describe, it, expect } from "vitest";
import { buildSetupSteps, type SetupInput } from "@/lib/couple/setup-steps";

const empty: SetupInput = {
  guestCountEstimate: null,
  hasContact: false,
  hasMenu: false,
  agendaCount: 0,
  locationCount: 0,
  guestTotal: 0,
  hasInvitation: false,
  invitationsSent: 0,
  roomCount: 1,
  confirmedRoomCount: 0,
  seatingHref: "/couple/seating/r1",
};

const ready: SetupInput = {
  guestCountEstimate: 120,
  hasContact: true,
  hasMenu: true,
  agendaCount: 3,
  locationCount: 2,
  guestTotal: 10,
  hasInvitation: true,
  invitationsSent: 6,
  roomCount: 1,
  confirmedRoomCount: 1,
  seatingHref: "/couple/seating/r1",
};

describe("buildSetupSteps", () => {
  it("starts at the first step with nothing done", () => {
    const p = buildSetupSteps(empty, {});
    expect(p.steps.map((s) => s.key)).toEqual(["guest-count", "contact", "menu", "agenda", "locations", "guests", "invitation", "send", "seating"]);
    expect(p.doneCount).toBe(0);
    expect(p.currentIndex).toBe(0);
  });

  it("is finished when every step is done", () => {
    const p = buildSetupSteps(ready, {});
    expect(p.doneCount).toBe(p.steps.length);
    expect(p.currentIndex).toBeNull();
  });

  it("suggests the first unfinished step even when later ones are already done", () => {
    const p = buildSetupSteps({ ...ready, hasMenu: false }, {});
    expect(p.steps[p.currentIndex!].key).toBe("menu");
    expect(p.doneCount).toBe(p.steps.length - 1);
  });

  it("leaves out steps for features the package does not include", () => {
    const off = { enabled: false, limit: null };
    const p = buildSetupSteps(empty, { agenda: off, locations: off, seating: off, personal_invite_links: off });
    expect(p.steps.map((s) => s.key)).toEqual(["guest-count", "contact", "menu", "guests", "invitation"]);
  });

  it("needs at least half of the guests invited before sending counts as done", () => {
    const send = (sent: number) => buildSetupSteps({ ...ready, invitationsSent: sent }, {}).steps.find((s) => s.key === "send")!;
    expect(send(4).done).toBe(false);
    expect(send(5).done).toBe(true);
    expect(send(4).status).toBe("Пратени 4 од 10, потребни се најмалку 5");
  });

  it("needs every room confirmed for seating, and skips seating without rooms", () => {
    const seating = (input: Partial<SetupInput>) => buildSetupSteps({ ...ready, ...input }, {}).steps.find((s) => s.key === "seating");
    expect(seating({ roomCount: 2, confirmedRoomCount: 1 })!.done).toBe(false);
    expect(seating({ roomCount: 2, confirmedRoomCount: 2 })!.done).toBe(true);
    expect(seating({ roomCount: 0, confirmedRoomCount: 0 })).toBeUndefined();
  });

  it("needs two programme points", () => {
    const agenda = (n: number) => buildSetupSteps({ ...ready, agendaCount: n }, {}).steps.find((s) => s.key === "agenda")!;
    expect(agenda(1).done).toBe(false);
    expect(agenda(2).done).toBe(true);
  });
});
