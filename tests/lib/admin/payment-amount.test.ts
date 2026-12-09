// @vitest-environment node
//
// Review fix (group E): a payment amount may have up to 2 decimals. The
// check used to compare n * 100 with its rounding, which floating point gets
// wrong for many 2-decimal amounts (4500.1 * 100 = 450010.00000000006).
import { describe, it, expect, vi } from "vitest";

vi.mock("@/lib/supabase/service-role", () => ({ createServiceRoleClient: vi.fn() }));

import { venueSchemas } from "@/lib/admin/venue-actions-core";

const base = {
  venueId: "11111111-1111-4111-8111-111111111111",
  receivedOn: "2026-12-01",
  periodFrom: "2026-12-01",
  periodTo: "2026-12-31",
  note: "",
};

describe("payment amount", () => {
  it("accepts amounts with up to 2 decimals, also those floating point can't hold exactly", () => {
    for (const amount of [4500.1, 0.07, 0.29, 1.1, 1500.5, 100, 99_999_999.99]) {
      expect(venueSchemas.addPayment.safeParse({ ...base, amount }).success, String(amount)).toBe(true);
    }
  });

  it("refuses more than 2 decimals", () => {
    for (const amount of [1.005, 0.001, 12.345]) {
      expect(venueSchemas.addPayment.safeParse({ ...base, amount }).error?.issues[0].message, String(amount)).toBe("Износот може да има најмногу 2 децимали.");
    }
  });
});
