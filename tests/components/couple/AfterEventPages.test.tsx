import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import { COUPLE_ACCESS_PHASE_HEADER } from "@/lib/couple/access";
import { FEATURE_KEYS } from "@/lib/entitlements/features";

// After the event the panel is read-only and the data is erased later: the
// main button takes the couple to what they can still do, download it all.

const world = vi.hoisted(() => ({ headers: {} as Record<string, string>, rows: {} as Record<string, unknown> }));
vi.mock("next/headers", () => ({ headers: async () => new Headers(world.headers) }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => {}, push: () => {} }), usePathname: () => "/couple" }));
vi.mock("@/lib/couple/page-reads", () => ({
  getEventSummaryOnce: async () => ({
    couple_names: "Ана и Марко", event_date: "2026-12-19", start_time: "18:00", end_time: "01:00", event_type: "wedding", status: "completed",
    venue_name: "Сала", guest_count_estimate: 160, guest_count_updated_at: null, seating_mode: "full", rsvp_deadline: null,
    rooms: [{ id: "r1", name: "Голема сала" }], agendaCount: 5, hasInvitation: true,
    guestStats: { total: 80, invitationsSent: 10, totalAttending: 65, confirmed: 32, declined: 16 }, checklistStats: { total: 9, done: 4 },
  }),
  getEventFeaturesOnce: async () => Object.fromEntries(FEATURE_KEYS.map((k) => [k, { enabled: true, limit: null }])),
}));
vi.mock("@/lib/couple/mini-event", () => ({ getMiniEventTables: async () => null }));
vi.mock("@/lib/media/album", () => ({ getStorageUsage: async () => null }));
vi.mock("@/lib/couple/change-marks", () => ({ loadCoupleMarks: async () => ({ unseen: {} }), NO_MARKS: { unseen: {} } }));
vi.mock("@/lib/couple/guests", () => ({ getGuestStats: async () => null }));
vi.mock("@/lib/couple/home-counts", () => ({
  getHomeCounts: async () => ({ confirmedRoomIds: [], reminderSet: false, photoCount: 8, greetingCount: 0 }),
  EMPTY_HOME_COUNTS: { confirmedRoomIds: [], reminderSet: false, photoCount: 0, greetingCount: 0 },
}));
vi.mock("@/components/couple/ReminderHeadsUpSlot", () => ({ ReminderHeadsUpSlot: () => null }));
vi.mock("@/lib/supabase/service-role", () => ({
  createServiceRoleClient: () => ({
    from: (table: string) => ({ select: () => ({ eq: () => ({ single: async () => ({ data: world.rows[table], error: null }) }) }) }),
  }),
}));

import Home from "@/app/couple/(protected)/page";
import Thanks from "@/app/couple/(protected)/thanks/page";

beforeEach(() => {
  world.rows = {
    events: { couple_names: "Ана и Марко", venue_id: "v1" },
    venues: { name: "Сала", address: null, phone: null, contact_email: null, website: null },
  };
});

describe.each([
  { phase: "active", main: { name: "Продолжи со организацијата", href: "/couple/seating/r1" }, thanks: { name: "Започни со чекор 1", href: "/couple/agenda" } },
  { phase: "memories", main: { name: "Преземи сè", href: "/couple/download" }, thanks: { name: "Преземи сè", href: "/couple/download" } },
])("the couple's pages, $phase", ({ phase, main, thanks }) => {
  beforeEach(() => {
    world.headers = { "x-couple-event-id": "e1", [COUPLE_ACCESS_PHASE_HEADER]: phase };
  });

  it("Почетна: the main button", async () => {
    const { container } = render(await Home());
    const start = container.querySelector<HTMLElement>(".st-start")!;
    expect(within(start).getByRole("link", { name: main.name })).toHaveAttribute("href", main.href);
    expect(within(start).getAllByRole("link")).toHaveLength(2);
    // No step is waiting for work after the event, so none is marked as the next one.
    const waiting = container.querySelectorAll(".hd-step:not(.is-done):not(.is-locked):not(.is-over)");
    expect(waiting.length > 0).toBe(phase === "active");
  });

  it("Благодарност: the button under the message", async () => {
    render(await Thanks());
    expect(screen.getByRole("link", { name: thanks.name })).toHaveAttribute("href", thanks.href);
  });
});
