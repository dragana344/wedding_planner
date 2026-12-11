// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

const m = vi.hoisted(() => ({ updateGuest: vi.fn(async () => ({ id: "g" })) }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/entitlements/server", () => ({ eventHasFeature: vi.fn(async () => true) }));
vi.mock("@/lib/couple/guests", () => ({
  updateGuest: m.updateGuest,
  getGuest: vi.fn(async () => ({ party_size: 1 })),
}));
vi.mock("@/lib/couple/rsvp-answers", () => ({ trackCoupleEdit: (_e: string, _g: string, write: () => unknown) => write() }));
vi.mock("@/lib/couple/numbers-changes", () => ({ noteNumbersChange: vi.fn() }));
vi.mock("@/lib/changes/server", () => ({ coupleActorName: vi.fn(async () => "x") }));

import { PATCH } from "@/app/api/couple/guests/[id]/route";

const ID = "11111111-1111-4111-8111-111111111111";

async function saved(extra: Record<string, unknown>) {
  const res = await PATCH(
    new NextRequest(`http://localhost/api/couple/guests/${ID}`, {
      method: "PATCH",
      headers: { "x-couple-event-id": "e1", "content-type": "application/json" },
      body: JSON.stringify({ full_name: "Гостин", party_size: 1, side: "shared", attendance: "all_day", ...extra }),
    }),
    { params: { id: ID } },
  );
  expect(res.status).toBe(200);
  return (m.updateGuest.mock.calls[0] as unknown[])[2] as Record<string, unknown>;
}

beforeEach(() => vi.clearAllMocks());

describe("PATCH /api/couple/guests/[id] and group_name (0229)", () => {
  it("leaves the group alone when it is not sent", async () => {
    expect(await saved({})).not.toHaveProperty("group_name");
  });
  it.each(["", null])("passes %j on, which clears the group", async (value) => {
    const input = await saved({ group_name: value });
    expect(input).toHaveProperty("group_name");
    expect(input.group_name || null).toBeNull();
  });
});
