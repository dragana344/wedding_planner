import { describe, it, expect, vi, afterEach } from "vitest";
import { getReport } from "@/lib/venue/reports";
import * as logModule from "@/lib/log";

vi.mock("@/lib/venue/rooms", () => ({ listRoomsWithSeatTotals: async () => [] }));

// The report used to stop silently at 5000 events (final review finding).
// It now reads every page of venue_report_events (0187), 1000 rows a page,
// with a logged ceiling of 50 pages as a guard.

function stubClient(total: number) {
  const ranges: [number, number][] = [];
  const client = {
    rpc: () => ({
      range: (from: number, to: number) => {
        ranges.push([from, to]);
        const n = Math.max(0, Math.min(to + 1, total) - from);
        return Promise.resolve({ data: Array.from({ length: n }, (_, i) => row(`e${from + i}`)), error: null });
      },
    }),
  };
  return { client: client as unknown as import("@supabase/supabase-js").SupabaseClient, ranges };
}

function row(id: string) {
  return {
    id, event_date: "2027-01-01", event_type: "wedding", status: "confirmed", room_ids: [], total_price: null, paid: 0,
    guests: 10, guests_source: "estimate", guests_estimated: 0, deleted: false,
  };
}

describe("getReport — every page", () => {
  afterEach(() => vi.restoreAllMocks());

  it("reads past the first 1000 rows (and 5000) without losing any", async () => {
    const logSpy = vi.spyOn(logModule, "log").mockImplementation(() => {});
    const { client, ranges } = stubClient(5200);
    const report = await getReport(client, "v1", {});
    expect(report.totals.events).toBe(5200);
    expect(ranges).toHaveLength(6);
    expect(logSpy).not.toHaveBeenCalled();
  });

  it("logs a warning when the page ceiling is reached", async () => {
    const logSpy = vi.spyOn(logModule, "log").mockImplementation(() => {});
    const { client } = stubClient(60_000);
    await getReport(client, "v1", {});
    expect(logSpy).toHaveBeenCalledWith("warn", "report_event_bound_reached", { venue_id: "v1", max: 50_000 });
  });
});
