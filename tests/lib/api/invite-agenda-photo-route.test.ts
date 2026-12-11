// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

const m = vi.hoisted(() => ({ inviteAgendaPhotoUrl: vi.fn() }));
vi.mock("@/lib/couple/invite-agenda-photo", () => m);
vi.mock("@/lib/security/rate-limit", async (orig) => ({ ...(await orig<object>()), checkRateLimit: vi.fn(async () => ({ ok: true })) }));

import { GET } from "@/app/api/invite/[slug]/agenda/[itemId]/photo/route";

const ITEM = "11111111-1111-4111-8111-111111111111";
const call = (qs = "", id = ITEM) =>
  GET(new NextRequest(`http://localhost/api/invite/abc-def/agenda/${id}/photo${qs}`), { params: Promise.resolve({ slug: "abc-def", itemId: id }) } as never);

beforeEach(() => vi.clearAllMocks());

describe("GET /api/invite/[slug]/agenda/[itemId]/photo", () => {
  it("answers 307 to the signed link with no-store, passing the guest token", async () => {
    m.inviteAgendaPhotoUrl.mockResolvedValue("https://x.supabase.co/signed?t=1");
    const res = await call("?g=TOKEN");
    expect(res.status).toBe(307);
    expect(res.headers.get("location")).toBe("https://x.supabase.co/signed?t=1");
    expect(res.headers.get("cache-control")).toBe("private, no-store");
    expect(m.inviteAgendaPhotoUrl).toHaveBeenCalledWith("abc-def", ITEM, "TOKEN");
  });

  it("without ?g= asks as the shared link", async () => {
    m.inviteAgendaPhotoUrl.mockResolvedValue("https://x/y");
    await call();
    expect(m.inviteAgendaPhotoUrl).toHaveBeenCalledWith("abc-def", ITEM, null);
  });

  it("answers an identical 404 for anything not visible, (a malformed item id is a 400, nothing is looked up)", async () => {
    m.inviteAgendaPhotoUrl.mockResolvedValue(null);
    const res = await call("?g=TOKEN");
    expect(res.status).toBe(404);
    expect(res.headers.get("cache-control")).toBe("private, no-store");
    expect(res.headers.get("location")).toBeNull();
    expect((await call("", "not-a-uuid")).status).toBe(400);
  });
});
