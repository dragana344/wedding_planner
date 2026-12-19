// @vitest-environment node
import { describe, it, expect, vi } from "vitest";
import { NextRequest } from "next/server";

vi.mock("server-only", () => ({}));
const g = (id: string, full_name: string, extra: object) => ({
  id, full_name, phone: null, email: null, side: "bride", group_name: null, party_size: 1, children_count: 0, no_meal_count: 0,
  rsvp_status: "pending", attendance: "all_day", menu_counts: {}, allergies: null, rsvp_comment: null, invitation_sent_at: null, invitation_channel: null, ...extra,
});
vi.mock("@/lib/couple/guests", () => ({
  listGuests: vi.fn(async () => [g("a", "Ана", { rsvp_status: "confirmed" }), g("b", "Борис", { side: "groom", rsvp_status: "declined" })]),
  getEventMenuNames: vi.fn(async () => []),
  loadGuestSeats: vi.fn(async () => ({ b: [{ table: "Маса 1", seat: 1 }] })),
}));

import { GET } from "@/app/api/couple/guests/export/route";

const csv = async (query = "") => {
  const res = await GET(new NextRequest(`http://localhost/api/couple/guests/export${query}`, { headers: { "x-couple-event-id": "e1" } }), { params: {} });
  return { status: res.status, text: await res.text() };
};

describe("GET /api/couple/guests/export (CSV)", () => {
  it("everyone without a filter, only the chosen guests with one", async () => {
    expect((await csv()).text).toMatch(/Ана[\s\S]*Борис/);
    const confirmed = await csv("?filter=confirmed");
    expect(confirmed.text).toContain("Ана");
    expect(confirmed.text).not.toContain("Борис");
    const table = await csv(`?filter=${encodeURIComponent("table:Маса 1")}`);
    expect(table.text).toContain("Борис");
    expect(table.text).not.toContain("Ана;");
  });
  it("refuses an unknown filter instead of exporting everyone", async () => {
    const res = await csv("?filter=nesto");
    expect(res.status).toBe(400);
    expect(JSON.parse(res.text)).toEqual({ error: "Непознат избор за извоз." });
  });
});
