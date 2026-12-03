import { describe, it, expect } from "vitest";
import { BUDGET_CATEGORIES } from "@/lib/couple/budget-categories";
import { UUID_RE, isUuid } from "@/lib/api/schemas";
import { sortBudgetItems } from "@/lib/couple/budget-categories";
import { toMinutes } from "@/lib/venue/time-of-day";

// Untangle batch 4: copies of small helpers are replaced by one each. The
// copies' bodies are quoted here as they were.

const categoryIndex = (id: string) => {
  const idx = BUDGET_CATEGORIES.findIndex((c) => c.id === id);
  return idx === -1 ? BUDGET_CATEGORIES.length : idx;
};
const sortCopy = <T extends { category: string; created_at: string }>(items: T[]) =>
  [...items].sort((a, b) => {
    const catDiff = categoryIndex(a.category) - categoryIndex(b.category);
    if (catDiff !== 0) return catDiff;
    return a.created_at.localeCompare(b.created_at);
  });
const toMinutesCopy = (time: string) => {
  const [h, m] = time.split(":").map(Number);
  return h * 60 + m;
};
const ADMIN_UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const SORT_INPUT = [
  { category: "other", created_at: "2027-01-02", n: 1 },
  { category: "catering", created_at: "2027-01-03", n: 2 },
  { category: "unknown-one", created_at: "2027-01-01", n: 3 },
  { category: "catering", created_at: "2027-01-01", n: 4 },
  { category: "attire", created_at: "2027-01-01", n: 5 },
];

describe("small helper copies", () => {
  it("the budget sort: category order, unknown last, then oldest first", () => {
    expect(sortCopy(SORT_INPUT).map((i) => i.n)).toEqual([4, 2, 5, 1, 3]);
    expect(sortBudgetItems(SORT_INPUT)).toEqual(sortCopy(SORT_INPUT));
  });
  it("minutes of a time of day", () => {
    expect([toMinutesCopy("00:00"), toMinutesCopy("07:05"), toMinutesCopy("23:59:30")]).toEqual([0, 425, 1439]);
    expect(["00:00", "07:05", "23:59:30"].map(toMinutes)).toEqual([0, 425, 1439]);
  });
  it("the admin copies of the UUID check agree with the shared one", () => {
    const values = ["", "x", "11111111-2222-3333-4444-555555555555", "AAAAAAAA-BBBB-CCCC-DDDD-EEEEEEEEEEEE", "11111111-2222-3333-4444-55555555555", " 11111111-2222-3333-4444-555555555555"];
    expect(ADMIN_UUID_RE.source + ADMIN_UUID_RE.flags).toBe(UUID_RE.source + UUID_RE.flags);
    for (const v of values) expect(isUuid(v)).toBe(ADMIN_UUID_RE.test(v));
  });
});
