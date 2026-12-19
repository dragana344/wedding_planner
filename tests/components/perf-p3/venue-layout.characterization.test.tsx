/* eslint-disable @typescript-eslint/no-unused-vars -- the mock block is shared by the characterization and steps files */
import { describe, it, expect, beforeEach, vi } from "vitest";
import { isValidElement, type ReactElement } from "react";
import { calls, data, names, resetWorld, run, settle } from "./world";

vi.mock("@/lib/venue/login-alerts", () => ({ sendLoginAlertsAfterResponse: () => {} }));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw new Error(`NEXT_REDIRECT:${to}`);
  },
}));
vi.mock("@/lib/supabase/server", async () => {
  const w = await import("./world");
  const supabase = {
    auth: { getUser: () => w.read("getUser").then((user) => ({ data: { user } })) },
    from: (table: string) => ({
      select: () => ({
        eq: () => ({ maybeSingle: () => w.read("venueRow", table).then((r) => r) }),
      }),
    }),
  };
  return { createServerSupabaseClient: async () => supabase };
});
vi.mock("@/lib/venue/venue-access", async () => {
  const w = await import("./world");
  return { getVenueAccess: () => w.read("access") };
});
vi.mock("@/lib/entitlements/server", async () => {
  const w = await import("./world");
  return { getVenueFeatures: (id: string) => w.read("features", id) };
});
vi.mock("@/lib/venue/branding", async () => {
  const w = await import("./world");
  return { getVenueBranding: (id: string, enabled: boolean) => w.read("branding", id, enabled) };
});
vi.mock("@/lib/venue/unseen-changes", async () => {
  const w = await import("./world");
  return { listUnseenSections: (id: string) => w.read("unseen", id) };
});
vi.mock("@/lib/venue/notifications", async () => {
  const w = await import("./world");
  return { listVenueNotifications: (_s: unknown, id: string) => w.read("notifications", id) };
});
vi.mock("@/lib/support/venue-couple-tickets", async () => {
  const w = await import("./world");
  return { countVenueUnreadCoupleTickets: (id: string) => w.read("tickets", id) };
});
vi.mock("@/lib/venue/support", async () => {
  const w = await import("./world");
  return { listVenueSupportTickets: (id: string) => w.read("supportList", id) };
});
vi.mock("@/lib/log", async () => {
  const w = await import("./world");
  return { log: (level: string, event: string) => w.calls.push({ name: `log:${event}`, args: [level] }), errorFields: () => ({}) };
});
vi.mock("@/lib/venue/onboarding", async () => {
  const w = await import("./world");
  const facts = await import("@/lib/legal/facts");
  return {
    venueOwnerName: (id: string) => w.read("owner", id),
    onboardingStep: (u: { app_metadata?: Record<string, unknown> } | null, v: string | null | undefined) =>
      u?.app_metadata?.must_change_password === true ? "password" : v == null ? "terms" : null,
    termsUpdatePending: (v: string | null | undefined) => v != null && v !== facts.LEGAL_VERSION,
  };
});
vi.mock("@/components/venue/shell/PanelShell", () => ({ PanelShell: () => null }));
vi.mock("@/components/venue/BlockedScreen", () => ({ BlockedScreen: () => null }));
vi.mock("@/components/venue/BlockedSupport", () => ({ BlockedSupport: () => null }));
vi.mock("@/components/venue/onboarding/FirstLoginPassword", () => ({ FirstLoginPassword: () => null }));
vi.mock("@/components/venue/onboarding/TermsAcceptance", () => ({ TermsAcceptance: () => null }));

import VenueLayout from "@/app/venue/layout";
import { PanelShell } from "@/components/venue/shell/PanelShell";
import { BlockedScreen } from "@/components/venue/BlockedScreen";
import { FirstLoginPassword } from "@/components/venue/onboarding/FirstLoginPassword";
import { TermsAcceptance } from "@/components/venue/onboarding/TermsAcceptance";
import { FEATURE_KEYS } from "@/lib/entitlements/features";
import { LEGAL_VERSION } from "@/lib/legal/facts";

const VENUE = { id: "v1", name: "Сала Езеро" };
const allOn = () => new Proxy({}, { get: () => ({ enabled: true }) });
function render() {
  return VenueLayout({ children: null });
}
function seed() {
  resetWorld();
  Object.assign(data, {
    access: { status: "ok", venue: VENUE },
    venueRow: { data: { deletion_scheduled_for: null, terms_version: LEGAL_VERSION }, error: null },
    getUser: { id: "u1", app_metadata: {} },
    features: allOn(),
    branding: { logo: "x" },
    unseen: new Set(["a", "b"]),
    notifications: [{ unseen: false }, { unseen: true }],
    tickets: 3,
    owner: "Марија",
    supportList: [{ id: "t" }],
  });
}
const PANEL_READS = ["features", "branding", "unseen", "notifications", "tickets"];

type El = ReactElement<Record<string, unknown>>;
const el = async () => (await settle(render())) as unknown as El;

describe("venue layout: gates, results and fallbacks (pinned on the old code)", () => {
  beforeEach(seed);

  it("no access: redirects to /login and reads nothing else", async () => {
    data.access = { status: "none" };
    await expect(settle(render())).rejects.toThrow("NEXT_REDIRECT:/login");
    expect(names()).toEqual(["access"]);
  });

  it("blocked venue: the blocked screen with its three fallbacks, no panel reads", async () => {
    data.access = { status: "blocked", reason: "r", venueId: "v1", deletionScheduledFor: null };
    data.owner = null;
    data.supportList = new Error("y");
    data.tickets = new Error("z");
    const e = await el();
    expect(e.type).toBe(BlockedScreen);
    expect(e.props).toMatchObject({ hasOwner: false });
    expect(names()).toContain("log:blocked_venue_tickets_read_failed");
    for (const r of PANEL_READS.filter((r) => r !== "tickets")) expect(names()).not.toContain(r);
    expect(names().filter((n) => n === "getUser")).toHaveLength(0);
    // T1.3: with an owner login the page never reads the tickets; the manager asks for them.
    calls.length = 0;
    data.owner = "Марија";
    expect((await el()).props).toMatchObject({ hasOwner: true });
    expect(names()).not.toContain("supportList");
  });

  it("password screen: no features, branding, badge reads", async () => {
    data.getUser = { id: "u1", app_metadata: { must_change_password: true } };
    expect((await el()).type).toBe(FirstLoginPassword);
    for (const r of PANEL_READS) expect(names()).not.toContain(r);
  });

  it("terms screen: owner name read, no panel reads", async () => {
    data.venueRow = { data: { deletion_scheduled_for: null, terms_version: null }, error: null };
    const e = await el();
    expect(e.type).toBe(TermsAcceptance);
    expect(e.props).toMatchObject({ venueName: "Сала Езеро", ownerName: "Марија" });
    for (const r of PANEL_READS) expect(names()).not.toContain(r);
  });

  it("panel: badges, dots, locked features and branding come from the reads", async () => {
    data.features = Object.fromEntries(FEATURE_KEYS.map((k) => [k, { enabled: k !== "seating" }]));
    data.venueRow = { data: { deletion_scheduled_for: "2027-01-01", terms_version: "0.1" }, error: null };
    const e = await el();
    expect(e.type).toBe(PanelShell);
    expect(e.props.badges).toEqual({ "/venue/events": 2, "/venue/support": 3 });
    expect(e.props.dots).toEqual({ "/venue/notifications": true });
    expect(e.props.deletionScheduledFor).toBe("2027-01-01");
    expect(e.props.lockedFeatures).toEqual(["seating"]);
    expect(e.props.termsUpdatePending).toBe(true);
    expect(e.props.brand).toEqual({ logo: "x" });
    expect(calls.find((c) => c.name === "branding")!.args).toEqual(["v1", true]);
  });

  it("each badge falls back on its own error and logs; the panel still opens", async () => {
    data.unseen = new Error("u");
    data.notifications = new Error("n");
    data.tickets = new Error("t");
    const e = await el();
    expect(e.type).toBe(PanelShell);
    expect(e.props.badges).toEqual({ "/venue/events": 0, "/venue/support": 0 });
    expect(e.props.dots).toEqual({ "/venue/notifications": false });
    expect(names()).toEqual(expect.arrayContaining(["log:venue_events_badge_failed", "log:venue_notifications_badge_failed", "log:venue_support_badge_failed"]));
  });

  it("a failed venue-row read is logged and never blocks the panel", async () => {
    data.venueRow = { data: null, error: { message: "boom" } };
    expect((await el()).type).toBe(PanelShell);
    expect(names()).toContain("log:venue_row_read_failed");
  });

  it("features failing fails the layout; branding is not read", async () => {
    data.features = new Error("features down");
    await expect(settle(render())).rejects.toThrow("features down");
    expect(names()).not.toContain("branding");
  });

  it("the second getUser still happens once, after the access check", async () => {
    await el();
    expect(names().filter((n) => n === "getUser")).toHaveLength(1);
    expect(names().indexOf("access")).toBeLessThan(names().indexOf("getUser"));
  });
});
