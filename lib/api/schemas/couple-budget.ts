// lib/api/schemas/couple-budget.ts
//
// Couple dashboard budget: lines and their payments.
// Part of the request schemas behind "@/lib/api/schemas" (SEC-004); see the header there.

import { z } from "zod";
import { NAME_MAX, TEXT_MAX, MONEY_MAX, uuid, loadedUpdatedAt, name, optionalText, finite, dateOnly } from "@/lib/api/schemas/primitives";

// ---------------------------------------------------------------------------
// Couple: budget

export const BUDGET_CATEGORY_IDS = [
  "catering",
  "photography",
  "videography",
  "flowers_decor",
  "music_entertainment",
  "attire",
  "invitations_stationery",
  "transportation",
  "other",
] as const;

export const BUDGET_PAID_BY_MAX = 60;
export const BUDGET_PAYMENT_NOTE_MAX = 200;
// The database takes amounts below MONEY_MAX (0201 and the items' own checks), not MONEY_MAX itself.
// Two decimals at most: a payment of 0.004 would show as 0 and still change the total.
const CENTS_ERROR = "Внесете износ со најмногу две децимали.";
const budgetMoney = finite.min(0).lt(MONEY_MAX).multipleOf(0.01, { error: CENTS_ERROR });

export const budgetItemBody = z.object({
  category: z.enum(BUDGET_CATEGORY_IDS),
  custom_label: optionalText(NAME_MAX),
  name,
  estimated_amount: budgetMoney.nullable().optional(),
  // "Платено досега" becomes the line's first payment: the same limits as a payment's.
  paid_amount: budgetMoney.nullable().optional(),
  paid_by: optionalText(BUDGET_PAID_BY_MAX),
  payment_date: dateOnly.nullable().optional(),
  notes: optionalText(TEXT_MAX),
});
// 0201: what is paid lives in the line's payments, so an edit carries only
// the line's own fields (z.object drops the rest) and the version it loaded.
export const budgetItemUpdateBody = budgetItemBody
  .omit({ paid_amount: true, paid_by: true, payment_date: true })
  .extend({ updated_at: loadedUpdatedAt });

export const budgetPaymentParams = z.object({ id: uuid, paymentId: uuid });
export const budgetPaymentBody = z.object({
  amount: finite.positive({ error: "Внесете износ поголем од 0." }).lt(MONEY_MAX).multipleOf(0.01, { error: CENTS_ERROR }),
  paid_on: dateOnly.nullable().optional(),
  paid_by: optionalText(BUDGET_PAID_BY_MAX),
  note: optionalText(BUDGET_PAYMENT_NOTE_MAX),
});
export const budgetPaymentUpdateBody = budgetPaymentBody.extend({ updated_at: loadedUpdatedAt });
