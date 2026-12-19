// @vitest-environment node
import { describe, it, expect } from "vitest";
import { MONEY_MAX, budgetItemBody, budgetItemUpdateBody, budgetPaymentBody, budgetPaymentParams, parseInput } from "@/lib/api/schemas";

// Group D, budget: an item's payments (0201) and the edit that carries the
// version it loaded (decision 3).

describe("budgetPaymentBody", () => {
  const id = "11111111-1111-4111-8111-111111111111";

  it("needs only an amount above 0; date, who paid and note are optional", () => {
    expect(budgetPaymentBody.parse({ amount: 0.5 })).toEqual({ amount: 0.5 });
    expect(budgetPaymentBody.parse({ amount: 1000, paid_on: "2027-03-01", paid_by: "Ана", note: "Капаро" })).toEqual({
      amount: 1000, paid_on: "2027-03-01", paid_by: "Ана", note: "Капаро",
    });
    expect(budgetPaymentBody.safeParse({ amount: 10, paid_on: "", paid_by: null, note: null }).success).toBe(true);
    for (const amount of [0, -1, "100", null, undefined, Number.NaN, Number.POSITIVE_INFINITY, 1e12 + 1]) {
      expect(budgetPaymentBody.safeParse({ amount }).success, String(amount)).toBe(false);
    }
  });

  it("stops below the database's bound (amount < 1e12), not at it", () => {
    expect(budgetPaymentBody.safeParse({ amount: MONEY_MAX }).success).toBe(false);
    expect(budgetPaymentBody.safeParse({ amount: MONEY_MAX - 1 }).success).toBe(true);
  });

  it("says what is wrong with an amount of 0", () => {
    expect(parseInput(budgetPaymentBody, { amount: 0 }, "DEFAULT")).toEqual({ success: false, error: "Внесете износ поголем од 0." });
    expect(parseInput(budgetPaymentBody, { amount: 5, paid_by: 7 }, "DEFAULT")).toEqual({ success: false, error: "DEFAULT" });
  });

  it("bounds who paid at 60 and the note at 200 characters, and takes only a real date shape", () => {
    expect(budgetPaymentBody.safeParse({ amount: 1, paid_by: "а".repeat(60), note: "б".repeat(200) }).success).toBe(true);
    expect(budgetPaymentBody.safeParse({ amount: 1, paid_by: "а".repeat(61) }).success).toBe(false);
    expect(budgetPaymentBody.safeParse({ amount: 1, note: "б".repeat(201) }).success).toBe(false);
    expect(budgetPaymentBody.safeParse({ amount: 1, paid_on: "01.03.2027" }).success).toBe(false);
  });

  it("drops anything else, so a request cannot move a payment to another item or event", () => {
    expect(budgetPaymentBody.parse({ amount: 1, item_id: id, event_id: id, id, created_at: "2020-01-01" })).toEqual({ amount: 1 });
  });

  it("both ids in the path must be UUIDs", () => {
    expect(budgetPaymentParams.safeParse({ id, paymentId: id }).success).toBe(true);
    expect(budgetPaymentParams.safeParse({ id, paymentId: "1" }).success).toBe(false);
    expect(budgetPaymentParams.safeParse({ id: "x", paymentId: id }).success).toBe(false);
  });
});

describe("budget amounts: at most two decimals", () => {
  it("refuses 0.004 (shown as 0, it would still change the total) and says why", () => {
    expect(parseInput(budgetPaymentBody, { amount: 0.004 }, "DEFAULT")).toEqual({ success: false, error: "Внесете износ со најмногу две децимали." });
    expect(budgetPaymentBody.safeParse({ amount: 1500.5 }).success).toBe(true);
    expect(budgetPaymentBody.safeParse({ amount: 19.99 }).success).toBe(true);
    expect(budgetItemBody.safeParse({ category: "other", name: "Торта", estimated_amount: 10.123 }).success).toBe(false);
  });
});

describe("budgetItemBody (the add form)", () => {
  const item = { category: "catering", name: "Торта" };

  it("'who paid' has the payment's limit of 60 characters, as the database stores it", () => {
    expect(budgetItemBody.safeParse({ ...item, paid_amount: 10, paid_by: "а".repeat(60) }).success).toBe(true);
    expect(budgetItemBody.safeParse({ ...item, paid_amount: 10, paid_by: "а".repeat(61) }).success).toBe(false);
  });

  it("amounts stop below the database's bound", () => {
    for (const field of ["paid_amount", "estimated_amount"]) {
      expect(budgetItemBody.safeParse({ ...item, [field]: MONEY_MAX }).success, field).toBe(false);
      expect(budgetItemBody.safeParse({ ...item, [field]: MONEY_MAX - 1 }).success, field).toBe(true);
      expect(budgetItemBody.safeParse({ ...item, [field]: 0 }).success, field).toBe(true);
    }
  });
});

describe("budgetItemUpdateBody", () => {
  const item = { category: "catering", custom_label: null, name: "Торта", estimated_amount: 100, notes: null };

  it("carries the item's own fields and the version it loaded; what is paid is not part of an edit", () => {
    const parsed = budgetItemUpdateBody.parse({
      ...item, paid_amount: 999, paid_by: "x", payment_date: "2027-01-01", updated_at: "2026-11-29T10:00:00.123456+00:00",
    });
    expect(parsed).toEqual({ ...item, updated_at: "2026-11-29T10:00:00.123456+00:00" });
  });

  it("the version is optional, but must be a timestamp when sent", () => {
    expect(budgetItemUpdateBody.safeParse(item).success).toBe(true);
    expect(budgetItemUpdateBody.safeParse({ ...item, updated_at: "2026-11-29T10:00:00Z" }).success).toBe(true);
    expect(budgetItemUpdateBody.safeParse({ ...item, updated_at: "yesterday" }).success).toBe(false);
    expect(budgetItemUpdateBody.safeParse({ ...item, updated_at: 5 }).success).toBe(false);
  });

  it("still enforces the category and the planned amount", () => {
    expect(budgetItemUpdateBody.safeParse({ ...item, category: "yacht" }).success).toBe(false);
    expect(budgetItemUpdateBody.safeParse({ ...item, estimated_amount: -1 }).success).toBe(false);
  });
});
