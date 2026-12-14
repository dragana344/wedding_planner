import { NextResponse } from "next/server";
import { withCoupleEvent } from "@/lib/api/handler";
import { budgetPaymentParams, budgetPaymentUpdateBody } from "@/lib/api/schemas";
import { refuseStale } from "@/lib/api/stale";
import { updateBudgetPayment, deleteBudgetPayment } from "@/lib/couple/budget";

// Both answer with the whole line as it is after the change (see ../route.ts).
// A save made from an older version of the payment gets a 409 with the line as it is now.
export const PATCH = withCoupleEvent(
  ({ eventId, params, body }) =>
    refuseStale(async () => {
      const item = await updateBudgetPayment(
        eventId,
        params.id,
        params.paymentId,
        {
          amount: body.amount,
          paid_on: body.paid_on || null,
          paid_by: body.paid_by?.trim() || null,
          note: body.note?.trim() || null,
        },
        body.updated_at,
      );
      return NextResponse.json(item);
    }),
  { feature: "budget", params: budgetPaymentParams, body: budgetPaymentUpdateBody, fallbackError: "Не успеа ажурирањето на плаќањето." },
);

export const DELETE = withCoupleEvent(
  async ({ eventId, params }) => {
    const item = await deleteBudgetPayment(eventId, params.id, params.paymentId);
    return NextResponse.json(item);
  },
  { feature: "budget", params: budgetPaymentParams, fallbackError: "Не успеа бришењето на плаќањето." },
);
