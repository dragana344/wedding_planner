import { describe, it, expect } from "vitest";
import { buildStepFlow, firstOpenStep, nextBlockedReason, nextHref, nextStep, prevStep, STEP_INTROS, stepFromLocation, THANKS_HREF } from "@/lib/couple/step-flow";
import { buildHomeSteps } from "@/lib/couple/home-steps";
import { buildCoupleNavItems } from "@/components/couple/shell/nav";
import { mapLinkStatus, mapLinkWarning } from "@/lib/couple/agenda-place";

const base = { rooms: [{ id: "r1" }], isWedding: true, lockedFeatures: [] as never[] };

describe("step flow", () => {
  it("lists the nine steps in order", () => {
    expect(buildStepFlow(base).map((s) => s.n)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9]);
    expect(Object.keys(STEP_INTROS)).toHaveLength(9);
  });

  it("walks next and prev, and ends at the thank-you screen", () => {
    const flow = buildStepFlow(base);
    expect(prevStep(flow, 1)).toBeNull();
    expect(nextStep(flow, 1)?.n).toBe(2);
    expect(prevStep(flow, 2)?.n).toBe(1);
    expect(nextHref(flow, 9)).toBe(THANKS_HREF);
    expect(nextHref(flow, 8)).toBe("/couple/packages");
  });

  it("skips locked steps", () => {
    const flow = buildStepFlow({ rooms: [], isWedding: false, lockedFeatures: ["reminders", "checklist"] });
    expect(nextStep(flow, 2)?.n).toBe(3);
    expect(nextStep(flow, 4)?.n).toBe(6);
    expect(prevStep(flow, 9)?.n).toBe(7);
    expect(flow.find((s) => s.n === 4)!.href).toBe("/couple/guests#invites");
  });

  it("passes over a mini-event's step 4 when the package cannot send invitations", () => {
    const flow = buildStepFlow({ rooms: [], isWedding: true, lockedFeatures: ["personal_invite_links"] });
    expect(nextStep(flow, 3)?.n).toBe(5);
    // With tables the step is still there: they are arranged without sending anything.
    expect(nextStep(buildStepFlow({ ...base, lockedFeatures: ["personal_invite_links"] }), 3)?.n).toBe(4);
  });

  it("puts the guests before the tables, points step 4 at the first room and keeps the anchor of step 5", () => {
    const flow = buildStepFlow(base);
    expect(flow.find((s) => s.n === 3)!.href).toBe("/couple/guests");
    expect(flow.find((s) => s.n === 4)!.href).toBe("/couple/seating/r1");
    expect(flow.find((s) => s.n === 5)!.href).toBe("/couple/guests#reminder");
  });

  it("agrees with the sidebar and Почетна on numbers and hrefs", () => {
    const flow = buildStepFlow(base);
    const nav = buildCoupleNavItems([{ id: "r1", name: "Сала" }]).filter((i) => i.step);
    for (const item of nav) expect(flow.find((s) => s.n === item.step)!.href).toBe(item.href);
    const home = buildHomeSteps({
      agendaCount: 0, hasInvitation: false, guestTotal: 0, invitationsSent: 0,
      confirmedPeople: 0, pendingGuests: 0, rooms: [{ id: "r1", name: "Сала" }], confirmedRoomIds: [], reminderSet: false,
      checklist: { total: 0, open: 0 }, photoCount: 0, greetingCount: 0, lockedFeatures: [],
    });
    for (const s of home.steps) expect(flow.find((f) => f.n === s.n)!.href).toBe(s.href);
  });

  it("keeps step 4 (seating) in its place: back to 3, forward to 5 (or 6), never blocked", () => {
    const flow = buildStepFlow(base);
    expect(prevStep(flow, 4)?.n).toBe(3);
    expect(nextStep(flow, 4)?.n).toBe(5);
    expect(nextHref(flow, 4)).toBe("/couple/guests#reminder");
    // reminders locked: forward goes to the greetings
    const plain = buildStepFlow({ rooms: [{ id: "r1" }], isWedding: false, lockedFeatures: ["reminders"] });
    expect(nextStep(plain, 4)?.n).toBe(6);
    // the seating page asks without an agenda count: nothing blocks ПОНАТАМУ from step 4
    expect(nextBlockedReason(4, 0)).toBeNull();
    expect(stepFromLocation("/couple/seating/r1", "")).toBe(4);
  });

  it("blocks ПОНАТАМУ only on step 1 with an empty agenda", () => {
    expect(nextBlockedReason(1, 0)).not.toBeNull();
    expect(nextBlockedReason(1, 1)).toBeNull();
    for (let n = 2; n <= 9; n++) expect(nextBlockedReason(n, 0)).toBeNull();
  });

  it("picks the button target on Почетна", () => {
    const steps = [
      { n: 1, href: "/a", done: true, locked: false },
      { n: 2, href: "/b", done: false, locked: false },
      { n: 3, href: "/c", done: false, locked: false },
    ];
    expect(firstOpenStep(steps)).toEqual({ n: 2, href: "/b", started: true });
    // the reminder (step 5) is done by default and does not count as "started"
    expect(firstOpenStep([{ n: 1, href: "/a", done: false, locked: false }, { n: 5, href: "/e", done: true, locked: false }]).started).toBe(false)
    expect(firstOpenStep(steps.map((s) => ({ ...s, done: false })))).toEqual({ n: 1, href: "/a", started: false });
    expect(firstOpenStep([{ n: 1, href: "/a", done: true, locked: true }, { n: 2, href: "/b", done: false, locked: false }]).n).toBe(2);
  });
});

describe("map link check", () => {
  it.each([
    "https://www.google.com/maps/place/Skopje",
    "https://google.com/maps?q=x",
    "https://maps.app.goo.gl/abc123",
    "https://goo.gl/maps/abc",
    "https://maps.google.com/?q=x",
    "http://www.google.mk/maps/@41,21,15z",
  ])("accepts %s", (u) => expect(mapLinkStatus(u)).toBe("ok"));

  it("warns softly about other links and non-URLs, and stays quiet when empty", () => {
    expect(mapLinkStatus("")).toBe("empty");
    expect(mapLinkStatus("https://example.com/maps")).toBe("not-maps");
    expect(mapLinkStatus("https://www.google.com/search?q=x")).toBe("not-maps");
    expect(mapLinkStatus("not a link")).toBe("invalid");
    expect(mapLinkStatus("ftp://maps.app.goo.gl/x")).toBe("invalid");
    expect(mapLinkWarning("")).toBeNull();
    expect(mapLinkWarning("https://maps.app.goo.gl/x")).toBeNull();
    expect(mapLinkWarning("https://example.com")).toMatch(/Google Maps/);
  });
});

describe("stepFromLocation", () => {
  it("tells the steps on the guests page apart by the hash", () => {
    expect(stepFromLocation("/couple/guests", "#invites")).toBe(4);
    expect(stepFromLocation("/couple/guests", "#reminder")).toBe(5);
    expect(stepFromLocation("/couple/guests", "")).toBe(3);
  });
  it("maps the other step pages and ignores non-step pages", () => {
    expect(stepFromLocation("/couple/seating/abc", "")).toBe(4);
    expect(stepFromLocation("/couple/agenda", "")).toBe(1);
    expect(stepFromLocation("/couple/album", "")).toBe(7);
    expect(stepFromLocation("/couple/budget", "")).toBeNull();
    expect(stepFromLocation("/couple/thanks", "")).toBeNull();
  });
});
