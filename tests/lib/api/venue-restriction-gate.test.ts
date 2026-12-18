// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from "vitest";
import { readFileSync, readdirSync, statSync } from "fs";
import path from "path";
import { NextRequest, NextResponse } from "next/server";

// Group E decision 4: a read-only venue's changes are refused before any
// /api/venue route runs (lib/api/handler.ts → lib/venue/restriction-gate.ts),
// and a read-only venue's couples get the same treatment as the "memories"
// period (withCoupleEvent, the header set by proxy.ts).

const rpc = vi.hoisted(() => ({ result: { data: null as unknown, error: null as unknown }, calls: 0 }));
vi.mock("@/lib/supabase/server", () => ({
  createServerSupabaseClient: async () => ({
    rpc: async (name: string) => {
      rpc.calls++;
      expect(name).toBe("my_venue_restriction");
      return rpc.result;
    },
  }),
}));

import { withCoupleEvent, withPublic } from "@/lib/api/handler";
import { isGatedVenueWrite } from "@/lib/venue/restriction";

const VENUE_READ_ONLY = "Сметката е само за читање — контактирајте нè.";
const COUPLE_READ_ONLY = "Локалот е привремено во режим само за читање.";

const handler = vi.fn(async () => NextResponse.json({ ok: true }));
beforeEach(() => {
  handler.mockClear();
  rpc.calls = 0;
  rpc.result = { data: null, error: null };
});

function venueReq(method: string, pathname: string) {
  return new NextRequest(`http://localhost${pathname}`, {
    method,
    headers: { "content-type": "application/json" },
    body: method === "GET" ? undefined : "{}",
  });
}

describe("isGatedVenueWrite", () => {
  it("gates venue writes, not reads, and not the paths a read-only venue keeps", () => {
    expect(isGatedVenueWrite("/api/venue/rooms", "POST")).toBe(true);
    expect(isGatedVenueWrite("/api/venue/events/e1/status", "PATCH")).toBe(true);
    expect(isGatedVenueWrite("/api/venue/reservations/r1", "DELETE")).toBe(true);
    expect(isGatedVenueWrite("/api/venue/privacy/delete-account", "POST")).toBe(true);
    expect(isGatedVenueWrite("/api/venue/events/list", "GET")).toBe(false);
    for (const allowed of [
      "/api/venue/support",
      "/api/venue/support/t1",
      "/api/venue/privacy/export",
      // Review fixes: erasing an event's data on request is a legal right; a couple's new password keeps them able to sign in.
      "/api/venue/privacy/erase-event",
      "/api/venue/events/e1/regenerate-password",
      "/api/venue/managers/elevate",
      "/api/venue/managers/deauthorize",
      "/api/venue/managers/change-password",
      "/api/venue/managers/password-reset-notice/dismiss",
      "/api/venue/first-login",
      "/api/venue/terms",
      "/api/venue/space-check",
      "/api/venue/contact",
      "/api/venue/demo",
      "/api/venue/events/e1/changes/seen",
      "/api/venue/events/e1/menu-numbers/seen",
    ]) {
      expect(isGatedVenueWrite(allowed, "POST"), allowed).toBe(false);
    }
    // T0.5: an organizer's lost password or removal, never a new organizer or the shared login.
    expect(isGatedVenueWrite("/api/venue/events/e1/organizers/o1", "PATCH")).toBe(false);
    expect(isGatedVenueWrite("/api/venue/events/e1/organizers/o1", "DELETE")).toBe(false);
    expect(isGatedVenueWrite("/api/venue/events/e1/organizers/o1", "POST")).toBe(true);
    expect(isGatedVenueWrite("/api/venue/events/e1/organizers", "POST")).toBe(true);
    for (const method of ["POST", "PATCH", "DELETE"]) {
      expect(isGatedVenueWrite("/api/venue/events/e1/organizers/shared-login", method), method).toBe(true);
    }
    // Only exact matches: a look-alike path stays gated.
    expect(isGatedVenueWrite("/api/venue/supportx", "POST")).toBe(true);
    expect(isGatedVenueWrite("/api/venue/managers", "POST")).toBe(true);
    expect(isGatedVenueWrite("/api/venue/events/e1/regenerate-password/x", "POST")).toBe(true);
    expect(isGatedVenueWrite("/api/venue/privacy/erase-events", "POST")).toBe(true);
    expect(isGatedVenueWrite("/api/couple/notes", "POST")).toBe(false);
  });
});

describe("read-only venue gate (withPublic on /api/venue)", () => {
  const route = withPublic(handler, { fallbackError: "fb" });

  it("refuses every change of a read-only venue with 403 and the message, before the route runs", async () => {
    rpc.result = { data: "read_only", error: null };
    for (const m of ["POST", "PUT", "PATCH", "DELETE"]) {
      const res = await route(venueReq(m, "/api/venue/rooms"), { params: {} });
      expect(res.status, m).toBe(403);
      expect(await res.json()).toEqual({ error: VENUE_READ_ONLY });
    }
    expect(handler).not.toHaveBeenCalled();
  });

  it("lets reads and the kept paths through without asking", async () => {
    rpc.result = { data: "read_only", error: null };
    expect((await route(venueReq("GET", "/api/venue/rooms"), { params: {} })).status).toBe(200);
    expect((await route(venueReq("POST", "/api/venue/support"), { params: {} })).status).toBe(200);
    expect(rpc.calls).toBe(0);
  });

  it("lets changes through for the other levels and for a request without a venue", async () => {
    for (const level of ["none", "warning", null]) {
      rpc.result = { data: level, error: null };
      expect((await route(venueReq("POST", "/api/venue/rooms"), { params: {} })).status, String(level)).toBe(200);
    }
    // A blocked venue is refused by its routes as today (RLS hides the venue).
    rpc.result = { data: "blocked", error: null };
    expect((await route(venueReq("POST", "/api/venue/rooms"), { params: {} })).status).toBe(200);
  });

  // 0208: anon may not call my_venue_restriction; that refusal means "no session", and the route answers its own 401.
  it("passes a request without a session on to the route", async () => {
    rpc.result = { data: null, error: { code: "42501", message: "permission denied for function my_venue_restriction" } };
    expect((await route(venueReq("POST", "/api/venue/rooms"), { params: {} })).status).toBe(200);
    expect(handler).toHaveBeenCalled();
  });

  // Review fix: a route may let a view-only body through (seating's "initialize" when a room's plan is first opened).
  it("lets a body the route marks as view-only through, and refuses the rest", async () => {
    rpc.result = { data: "read_only", error: null };
    const seating = withPublic(handler, { fallbackError: "fb", parseJson: true, readOnlyAllowed: (body) => (body as { op?: string }).op === "initialize" });
    const post = (op: string) =>
      new NextRequest("http://localhost/api/venue/events/e1/seating", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ op }) });
    expect((await seating(post("initialize"), { params: {} })).status).toBe(200);
    expect(rpc.calls).toBe(0);
    const res = await seating(post("add"), { params: {} });
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ error: VENUE_READ_ONLY });
    expect(handler).toHaveBeenCalledTimes(1);
  });

  it("the seating route lets only \"initialize\" through", () => {
    const src = readFileSync(path.join(process.cwd(), "app/api/venue/events/[eventId]/seating/route.ts"), "utf8");
    expect(src).toContain('readOnlyAllowed: (body) => body.op === "initialize"');
  });

  it("refuses the change when the level cannot be read", async () => {
    rpc.result = { data: null, error: { message: "boom" } };
    const res = await route(venueReq("POST", "/api/venue/rooms"), { params: {} });
    expect(res.status).toBe(503);
    expect(handler).not.toHaveBeenCalled();
  });

  it("never gates a non-venue route", async () => {
    rpc.result = { data: "read_only", error: null };
    expect((await route(venueReq("POST", "/api/invite/abc/rsvp"), { params: {} })).status).toBe(200);
    expect(rpc.calls).toBe(0);
  });

  // The gate lives in withPublic: a venue route with a write method must use it.
  it("every /api/venue route with a write method goes through withPublic (or is a kept path)", () => {
    const root = path.join(process.cwd(), "app/api/venue");
    const files: string[] = [];
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const full = path.join(dir, name);
        if (statSync(full).isDirectory()) walk(full);
        else if (name === "route.ts") files.push(full);
      }
    };
    walk(root);
    const bypass: string[] = [];
    for (const file of files) {
      const src = readFileSync(file, "utf8");
      const pathname = "/" + path.relative(process.cwd(), path.dirname(file)).replace(/^app\//, "").replace(/\[([^\]]+)\]/g, "x");
      for (const m of ["POST", "PUT", "PATCH", "DELETE"]) {
        if (new RegExp(`export async function ${m}\\b`).test(src) && isGatedVenueWrite(pathname, m)) bypass.push(`${m} ${pathname}`);
        const wrapped = new RegExp(`export const ${m}\\s*=\\s*(\\w+)`).exec(src);
        if (wrapped && wrapped[1] !== "withPublic" && isGatedVenueWrite(pathname, m)) bypass.push(`${m} ${pathname}`);
      }
    }
    expect(bypass).toEqual([]);
  });
});

describe("a read-only venue's couples (withCoupleEvent)", () => {
  function coupleReq(method: string, venueReadOnly: boolean) {
    const headers: Record<string, string> = { "x-couple-event-id": "e1", "content-type": "application/json" };
    if (venueReadOnly) headers["x-couple-venue-read-only"] = "1";
    return new NextRequest("http://localhost/api/couple/notes", { method, headers, body: method === "GET" || method === "DELETE" ? undefined : "{}" });
  }
  const route = withCoupleEvent(handler, { fallbackError: "fb" });

  it("refuses the couple's changes with 403 and the venue message, keeps reading", async () => {
    for (const m of ["POST", "PUT", "PATCH", "DELETE"]) {
      const res = await route(coupleReq(m, true), { params: {} });
      expect(res.status, m).toBe(403);
      expect(await res.json()).toEqual({ error: COUPLE_READ_ONLY });
    }
    expect(handler).not.toHaveBeenCalled();
    expect((await route(coupleReq("GET", true), { params: {} })).status).toBe(200);
    expect((await route(coupleReq("POST", false), { params: {} })).status).toBe(200);
  });

  it("keeps the memories-period exceptions (support tickets, moderating guests' photos)", async () => {
    const allowed = withCoupleEvent(handler, { allowAfterEvent: true, fallbackError: "fb" });
    expect((await allowed(coupleReq("POST", true), { params: {} })).status).toBe(200);
  });
});
