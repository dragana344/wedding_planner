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

// Steps counted from the moment the layout starts; the access check is step 1.
describe("venue layout: sequential steps", () => {
  beforeEach(seed);

  it("panel path", async () => {
    const r = await run(render());
    expect(r.ok).toBe(true);
    expect(isValidElement(r.value)).toBe(true);
    expect({ reads: calls.filter((c) => !c.name.startsWith("log:")).length, steps: r.steps }).toEqual({ reads: 8, steps: 4 });
  });
});
