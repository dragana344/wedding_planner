import { NextResponse } from "next/server";
import { withCoupleEvent } from "@/lib/api/handler";
import { budgetPaymentBody, budgetPaymentParams } from "@/lib/api/schemas";
import { updateBudgetPayment, deleteBudgetPayment } from "@/lib/couple/budget";

// Both answer with the whole line as it is after the change (see ../route.ts).
export const PATCH = withCoupleEvent(
  async ({ eventId, params, body }) => {
    const item = await updateBudgetPayment(eventId, params.id, params.paymentId, {
      amount: body.amount,
      paid_on: body.paid_on || null,
      paid_by: body.paid_by?.trim() || null,
      note: body.note?.trim() || null,
    });
    return NextResponse.json(item);
  },
  { feature: "budget", params: budgetPaymentParams, body: budgetPaymentBody, fallbackError: "Не успеа ажурирањето на плаќањето." },
);

export const DELETE = withCoupleEvent(
  async ({ eventId, params }) => {
    const item = await deleteBudgetPayment(eventId, params.id, params.paymentId);
    return NextResponse.json(item);
  },
  { feature: "budget", params: budgetPaymentParams, fallbackError: "Не успеа бришењето на плаќањето." },
);
