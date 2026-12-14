// @vitest-environment node
import { describe, it, expect } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { kitchenTablesView } from "@/lib/venue/kitchen-tables";

// The API returns at most 1000 rows per request: a celebration with more
// occupied seats than that must still reach the kitchen whole.
const API_MAX_ROWS = 1000;
const SEATS = 1204;
const seatRow = (i: number) => ({
  room_id: "r1", element_id: `t${Math.floor(i / 10)}`, seat_number: (i % 10) + 1, status: "menu",
  menu_template_id: "m1", menu_name: "Месо", party_group: null, party_menus: null, allergy_note: null,
});

function fakeClient() {
  const answer = (rows: unknown) => {
    let [from, to] = [0, API_MAX_ROWS - 1];
    const q = {
      select: () => q, eq: () => q, order: () => q,
      range: (a: number, b: number) => ((from = a), (to = Math.min(b, a + API_MAX_ROWS - 1)), q),
      single: async () => ({ data: rows, error: null }),
      then: (done: (v: unknown) => unknown) => Promise.resolve({ data: (rows as unknown[]).slice(from, to + 1), error: null }).then(done),
    };
    return q;
  };
  return {
    from: () => answer({ event_rooms: [{ room_id: "r1", rooms: { id: "r1", name: "Сала" } }] }),
    rpc: (fn: string) =>
      answer(
        fn === "event_kitchen_seats" ? Array.from({ length: SEATS }, (_, i) => seatRow(i))
          : fn === "event_room_tables_for_staff" ? Array.from({ length: Math.ceil(SEATS / 10) }, (_, i) => ({ element_id: `t${i}`, label: null, ord: i + 1, capacity: 10 }))
            : [],
      ),
  } as unknown as SupabaseClient;
}

describe("kitchenTablesView with more than 1000 occupied seats", () => {
  it("counts every seat's menu", async () => {
    const view = await kitchenTablesView(fakeClient(), "e1", null);
    expect(view.tables).toHaveLength(Math.ceil(SEATS / 10));
    expect(view.totals.seats).toBe(SEATS);
    expect(view.totals.menus).toEqual([{ name: "Месо", count: SEATS }]);
  });
});
