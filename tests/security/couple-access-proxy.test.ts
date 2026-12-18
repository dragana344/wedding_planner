// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

// Group A task 2: proxy.ts turns the couple's access phase into a request
// header (never trusted from the browser) and explains a closed event.

vi.mock("@/lib/platform-settings", () => ({
  peekMaintenanceMode: () => false,
  isMaintenanceModeStale: () => false,
  refreshMaintenanceMode: async () => false,
  invalidateMaintenanceCache: () => {},
}));
const sessions = vi.hoisted(() => ({ checkCoupleSession: vi.fn(), validateAndRenewCoupleSession: vi.fn(async () => null) }));
vi.mock("@/lib/couple/session-verify", () => ({ ...sessions, COUPLE_ORGANIZER_ID_HEADER: "x-couple-organizer-id" }));

import { proxy } from "@/proxy";

function req(path: string, headers: Record<string, string> = {}) {
  return new NextRequest(new URL(path, "http://localhost:3000"), {
    headers: { host: "localhost:3000", cookie: "couple_session=tok", ...headers },
  });
}

beforeEach(() => sessions.checkCoupleSession.mockReset());

describe("couple access phase in proxy.ts", () => {
  it("forwards the session's phase and drops one sent by the browser", async () => {
    sessions.checkCoupleSession.mockResolvedValue({ session: { eventId: "e1", phase: "active" } });
    const res = await proxy(req("/api/couple/notes", { "x-couple-access-phase": "memories" }));
    expect(res.headers.get("x-middleware-request-x-couple-access-phase")).toBe("active");

    sessions.checkCoupleSession.mockResolvedValue({ session: { eventId: "e1", phase: "memories" } });
    const after = await proxy(req("/couple/budget"));
    expect(after.headers.get("x-middleware-request-x-couple-access-phase")).toBe("memories");
  });

  // Group E decision 4: a read-only venue makes the couple's panel read-only.
  it("forwards the venue's read-only flag and drops one sent by the browser", async () => {
    sessions.checkCoupleSession.mockResolvedValue({ session: { eventId: "e1", phase: "active", venueReadOnly: true } });
    const res = await proxy(req("/api/couple/notes"));
    expect(res.headers.get("x-middleware-request-x-couple-venue-read-only")).toBe("1");

    sessions.checkCoupleSession.mockResolvedValue({ session: { eventId: "e1", phase: "active", venueReadOnly: false } });
    const forged = await proxy(req("/api/couple/notes", { "x-couple-venue-read-only": "1" }));
    expect(forged.headers.get("x-middleware-request-x-couple-venue-read-only")).toBeNull();
  });

  // 0217: an organizer's own login is identified by id only.
  it("forwards the organizer's id from the session, never one sent by the browser", async () => {
    sessions.checkCoupleSession.mockResolvedValue({
      session: { eventId: "e1", organizerId: "11111111-1111-4111-8111-111111111111", phase: "active" },
    });
    const own = await proxy(req("/api/couple/guests"));
    expect(own.headers.get("x-middleware-request-x-couple-organizer-id")).toBe("11111111-1111-4111-8111-111111111111");

    // The shared login has no organizer id: a forged header must not survive.
    sessions.checkCoupleSession.mockResolvedValue({ session: { eventId: "e1", organizerId: null, phase: "active" } });
    const forged = await proxy(req("/api/couple/guests", { "x-couple-organizer-id": "22222222-2222-4222-8222-222222222222" }));
    expect(forged.headers.get("x-middleware-request-x-couple-organizer-id")).toBeNull();

    // Unauthenticated + forged header: still refused.
    sessions.checkCoupleSession.mockResolvedValue(null);
    const none = await proxy(req("/api/couple/guests", { "x-couple-organizer-id": "22222222-2222-4222-8222-222222222222" }));
    expect(none.status).toBe(401);
  });

  it("sends a closed event's page request to the login with the reason", async () => {
    sessions.checkCoupleSession.mockResolvedValue({ closed: true });
    const res = await proxy(req("/couple/budget"));
    expect(res.status).toBe(307);
    expect(new URL(res.headers.get("location")!).pathname + new URL(res.headers.get("location")!).search).toBe("/couple/login?reason=closed");
  });

  it("answers a closed event's API request with 401 and the message", async () => {
    sessions.checkCoupleSession.mockResolvedValue({ closed: true });
    const res = await proxy(req("/api/couple/notes"));
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ error: "Пристапот до овој настан заврши. За прашања контактирајте го локалот." });
  });

  it("keeps the plain redirect for a missing or expired session", async () => {
    sessions.checkCoupleSession.mockResolvedValue(null);
    const res = await proxy(req("/couple/budget"));
    expect(new URL(res.headers.get("location")!).search).toBe("");
  });

  // T0.4: dropped for every path, not only the ones the couple's gate covers.
  it("never forwards a browser's own x-couple headers, on any path or host", async () => {
    const forged = {
      "x-couple-event-id": "e-forged",
      "x-couple-organizer-id": "22222222-2222-4222-8222-222222222222",
      "x-couple-access-phase": "active",
      "x-couple-venue-read-only": "0",
    };
    for (const [path, host] of [["/", "localhost:3000"], ["/api/health", "localhost:3000"], ["/invite/x", "localhost:3000"], ["/couple/login", "localhost:3000"], ["/api/contact", "localhost:3000"]]) {
      const res = await proxy(req(path, { ...forged, host, cookie: "" }));
      for (const name of Object.keys(forged)) expect(res.headers.get(`x-middleware-request-${name}`), `${path} ${name}`).toBeNull();
      expect(res.headers.get("x-middleware-override-headers"), path).not.toContain("x-couple-");
    }
  });

  it("gates the exact path /api/couple too", async () => {
    sessions.checkCoupleSession.mockResolvedValue(null);
    expect((await proxy(req("/api/couple", { "x-couple-event-id": "e1" }))).status).toBe(401);
  });
});
