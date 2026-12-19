import { describe, it, expect, vi, beforeEach } from "vitest";

// T1.3: the venue's tickets to the support team are the manager's to read.
const m = vi.hoisted(() => ({
  venueId: vi.fn(async (): Promise<string | null> => "venue-1"),
  elevated: vi.fn(async (): Promise<unknown> => null),
  owner: vi.fn(async (): Promise<string | null> => "Марија"),
  list: vi.fn(async () => [{ id: "t1" }]),
  detail: vi.fn(async () => ({ ticket: { id: "t1" }, messages: [] })),
}));
vi.mock("@/lib/supabase/server", () => ({ createServerSupabaseClient: async () => ({}) }));
vi.mock("@/lib/venue/venue-access", () => ({ getStaffVenueIdAnyLevel: m.venueId }));
vi.mock("@/lib/venue/manager-guard", () => ({ requireManagerElevation: m.elevated }));
vi.mock("@/lib/venue/onboarding", () => ({ venueOwnerName: m.owner }));
vi.mock("@/lib/venue/support", async (original) => ({ ...(await original<typeof import("@/lib/venue/support")>()), listVenueSupportTickets: m.list }));

import { GET } from "@/app/api/venue/support/route";
import { supportCaller } from "@/lib/venue/support-caller";

const request = () => new Request("http://localhost/api/venue/support");
const get = () => GET(request() as never, { params: Promise.resolve({}) } as never);

beforeEach(() => {
  vi.clearAllMocks();
  m.venueId.mockResolvedValue("venue-1");
  m.elevated.mockResolvedValue(null);
  m.owner.mockResolvedValue("Марија");
});

describe("the venue's own support tickets", () => {
  it("are refused to the shared staff login without a manager", async () => {
    const res = await get();
    expect(res.status).toBe(403);
    expect(m.list).not.toHaveBeenCalled();
  });

  it("are listed for a signed-in manager, for that venue only", async () => {
    m.elevated.mockResolvedValue({ managerId: "m1" });
    const res = await get();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ tickets: [{ id: "t1" }] });
    expect(m.list).toHaveBeenCalledWith("venue-1");
  });

  it("stay readable in a venue that has no manager login at all", async () => {
    m.owner.mockResolvedValue(null);
    expect((await get()).status).toBe(200);
  });

  it("ask a signed-out caller to sign in", async () => {
    m.venueId.mockResolvedValue(null);
    expect(await supportCaller(request())).toMatchObject({ ok: false, status: 401 });
  });
});
