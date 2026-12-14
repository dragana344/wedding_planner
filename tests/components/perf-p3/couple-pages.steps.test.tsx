/* eslint-disable @typescript-eslint/no-unused-vars -- the mock block is shared by the characterization and steps files */
import { describe, it, expect, beforeEach, vi } from "vitest";
import { calls, count, data, findAll, names, resetWorld, run, settle } from "./world";

vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw new Error(`NEXT_REDIRECT:${to}`);
  },
}));
vi.mock("next/headers", () => ({
  headers: async () => new Headers({ "x-couple-event-id": "ev1" }),
}));
vi.mock("react", async (orig) => {
  const w = await import("./world");
  return { ...(await orig<typeof import("react")>()), cache: w.memoCache };
});
vi.mock("@/lib/couple/dashboard", async () => {
  const w = await import("./world");
  return { getEventSummary: (id: string) => w.read("summary", id) };
});
vi.mock("@/lib/entitlements/server", async () => {
  const w = await import("./world");
  return { getEventFeatures: (id: string) => w.read("features", id) };
});
vi.mock("@/lib/venue/branding", async () => {
  const w = await import("./world");
  return { getEventBranding: (id: string) => w.read("brand", id) };
});
vi.mock("@/lib/couple/event-theme-server", async () => {
  const w = await import("./world");
  return { getEventThemeId: (id: string) => w.read("themeId", id) };
});
vi.mock("@/lib/couple/change-marks", async () => {
  const w = await import("./world");
  return {
    loadCoupleMarks: (id: string) => w.read("marks", id),
    dotsFor: (m: unknown) => ({ dots: m }),
    NO_MARKS: { unseen: {}, newReplies: [], pendingAnswers: 0, venueNumbersUnseen: null },
  };
});
vi.mock("@/lib/couple/mini-event", async () => {
  const w = await import("./world");
  return { getMiniEventTables: (id: string) => w.read("miniTables", id) };
});
vi.mock("@/lib/media/album", async () => {
  const w = await import("./world");
  return { getStorageUsage: (id: string) => w.read("storage", id) };
});
vi.mock("@/lib/couple/guests", async () => {
  const w = await import("./world");
  return { getGuestStats: (id: string) => w.read("guestStats", id) };
});
vi.mock("@/lib/couple/home-counts", async () => {
  const w = await import("./world");
  return {
    getHomeCounts: (id: string) => w.read("counts", id),
    EMPTY_HOME_COUNTS: { confirmedRoomIds: [], reminderSet: false, photoCount: 0, greetingCount: 0 },
  };
});
vi.mock("@/lib/couple/home-steps", async () => {
  const w = await import("./world");
  return { buildHomeSteps: (input: unknown) => (w.calls.push({ name: "buildHomeSteps", args: [input] }), { steps: [], doneCount: 0, countedTotal: 0, percent: 0 }) };
});
vi.mock("@/lib/couple/step-flow", () => ({ firstOpenStep: () => ({ href: "/couple/x", started: false }), THANKS_HREF: "/couple/thanks" }));
vi.mock("@/lib/changes/couple-notice", () => ({ coupleNotice: () => null }));
vi.mock("@/components/couple/shell/CoupleShell", () => ({ CoupleShell: () => null }));
vi.mock("@/components/couple/EventHeroCard", () => ({ EventHeroCard: () => null }));
vi.mock("@/components/couple/ChangeNotice", () => ({ ChangeNotice: () => null }));
vi.mock("@/components/couple/ReminderHeadsUpSlot", () => ({ ReminderHeadsUpSlot: () => null }));
vi.mock("@/components/venue/shell/Icon", () => ({ Icon: () => null }));

import Layout from "@/app/couple/(protected)/layout";
import Page from "@/app/couple/(protected)/page";
import { CoupleShell } from "@/components/couple/shell/CoupleShell";
import { EventHeroCard } from "@/components/couple/EventHeroCard";
import { FEATURE_KEYS } from "@/lib/entitlements/features";

const SUMMARY = {
  id: "ev1", couple_names: "Ана и Борис", event_date: "2027-06-12", start_time: "18:00:00", end_time: "23:00:00", event_type: "wedding",
  guest_count_estimate: 100, guest_count_updated_at: null, venue_name: "Сала", seating_mode: "full", rooms: [{ id: "r1", name: "Сала" }],
  access_end: "2027-09-01", status: "active", rsvp_deadline: "2027-06-01", agendaCount: 1, hasInvitation: true, checklistStats: {},
  guestStats: { total: 10, confirmed: 5, declined: 1, invitationsSent: 8, totalAttending: 7 },
};
function seed() {
  resetWorld();
  Object.assign(data, {
    summary: SUMMARY,
    features: Object.fromEntries(FEATURE_KEYS.map((k) => [k, { enabled: k !== "seating" }])),
    brand: { logo: "b" },
    themeId: "gold",
    marks: { unseen: {}, newReplies: [], pendingAnswers: 0, venueNumbersUnseen: null },
    miniTables: { roomName: "Сала", tableLabels: ["1"] },
    storage: { limitBytes: null, photoBytes: 1, videoBytes: 2 },
    guestStats: { totalAttending: 9, childrenAttending: 1, menuRechoose: 0 },
    counts: { confirmedRoomIds: [], reminderSet: false, photoCount: 4, greetingCount: 2 },
  });
}
const both = () => Promise.all([Layout({ children: null }), Page()]);

// Layout and page render at the same time, so steps = the longest chain, and
// the interesting count is how many times each shared read is made.
describe("couple layout + dashboard page: reads and steps", () => {
  beforeEach(seed);

  it("one full-page request", async () => {
    const r = await run(both());
    expect(r.ok).toBe(true);
    expect({ summary: count("summary"), features: count("features"), total: calls.filter((c) => c.name !== "buildHomeSteps").length, steps: r.steps }).toEqual({
      summary: 1,
      features: 1,
      total: 9,
      steps: 1,
    });
  });
});
