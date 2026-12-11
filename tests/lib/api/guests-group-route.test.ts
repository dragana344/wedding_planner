// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

const m = vi.hoisted(() => ({ setGroupAttendance: vi.fn(async () => 3) }));
vi.mock("@/lib/entitlements/server", () => ({ eventHasFeature: vi.fn(async () => true) }));
vi.mock("@/lib/couple/guests", async () => {
  // The real normaliser: the route must match the stored name the way it was written.
  const actual = await vi.importActual<typeof import("@/lib/couple/guests")>("@/lib/couple/guests");
  return { normalizeGroupName: actual.normalizeGroupName, setGroupAttendance: m.setGroupAttendance };
});
vi.mock("server-only", () => ({}));

import { PATCH } from "@/app/api/couple/guests/group/route";

function req(body: unknown) {
  return new NextRequest("http://localhost/api/couple/guests/group", {
    method: "PATCH",
    headers: { "x-couple-event-id": "e1", "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

beforeEach(() => vi.clearAllMocks());

describe("PATCH /api/couple/guests/group (0229)", () => {
  it("updates the group for the session's event and answers with the count", async () => {
    const res = await PATCH(req({ group: "  Семејство   Петровски ", attendance: "restaurant_only" }), { params: {} });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ count: 3 });
    expect(m.setGroupAttendance).toHaveBeenCalledWith("e1", "Семејство Петровски", "restaurant_only");
  });

  it("refuses a blank or too long group and an unknown attendance", async () => {
    for (const body of [{ group: "   ", attendance: "all_day" }, { group: "a".repeat(61), attendance: "all_day" }, { group: "А", attendance: "nope" }]) {
      expect((await PATCH(req(body), { params: {} })).status).toBe(400);
    }
    expect(m.setGroupAttendance).not.toHaveBeenCalled();
  });
});
