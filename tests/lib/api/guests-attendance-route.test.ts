// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

const m = vi.hoisted(() => ({
  addGuest: vi.fn(),
  updateGuest: vi.fn(),
  getGuest: vi.fn(),
  trackCoupleEdit: vi.fn(async (_e: string, _g: string, write: () => Promise<unknown>) => write()),
  noteNumbersChange: vi.fn(),
}));
vi.mock("@/lib/entitlements/server", () => ({ eventHasFeature: vi.fn(async () => true) }));
vi.mock("@/lib/couple/guests", () => ({
  listGuests: vi.fn(),
  getGuestStats: vi.fn(),
  addGuest: m.addGuest,
  updateGuest: m.updateGuest,
  getGuest: m.getGuest,
  updateGuestStatus: vi.fn(),
  updateGuestSide: vi.fn(),
  updateGuestInvited: vi.fn(),
  setGuestMenuCounts: vi.fn(),
  deleteGuest: vi.fn(),
}));
vi.mock("@/lib/couple/rsvp-answers", () => ({ trackCoupleEdit: m.trackCoupleEdit }));
vi.mock("@/lib/couple/numbers-changes", () => ({ noteNumbersChange: m.noteNumbersChange }));

import { POST } from "@/app/api/couple/guests/route";
import { PATCH } from "@/app/api/couple/guests/[id]/route";

const ID = "11111111-1111-4111-8111-111111111111";
function req(method: string, body: unknown) {
  return new NextRequest("http://localhost/api/couple/guests", {
    method,
    headers: { "x-couple-event-id": "e1", "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

beforeEach(() => vi.clearAllMocks());

describe("guest routes carry attendance (D4)", () => {
  it("POST passes attendance to addGuest, and leaves it out when not sent", async () => {
    m.addGuest.mockResolvedValue({ id: ID });
    await POST(req("POST", { full_name: "Ана", attendance: "restaurant_only" }), { params: {} });
    expect(m.addGuest.mock.calls[0][1]).toMatchObject({ attendance: "restaurant_only" });
    await POST(req("POST", { full_name: "Борис" }), { params: {} });
    expect(m.addGuest.mock.calls[1][1]).not.toHaveProperty("attendance");
  });

  it("PATCH passes attendance to updateGuest and refuses an unknown value", async () => {
    m.getGuest.mockResolvedValue({ id: ID, party_size: 2 });
    m.updateGuest.mockResolvedValue({ id: ID });
    const ok = await PATCH(req("PATCH", { full_name: "Ана", party_size: 2, attendance: "restaurant_only" }), { params: { id: ID } });
    expect(ok.status).toBe(200);
    expect(m.updateGuest.mock.calls[0][2]).toMatchObject({ attendance: "restaurant_only" });
    // attendance-only edit: the venue's numbers did not move
    expect(m.noteNumbersChange).not.toHaveBeenCalled();
    const bad = await PATCH(req("PATCH", { full_name: "Ана", attendance: "nope" }), { params: { id: ID } });
    expect(bad.status).toBe(400);
  });
});
