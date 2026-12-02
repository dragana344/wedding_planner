import { NextResponse } from "next/server";
import { withCoupleEvent } from "@/lib/api/handler";
import { budgetPaymentBody, idParams } from "@/lib/api/schemas";
import { addBudgetPayment } from "@/lib/couple/budget";

// A payment towards one budget line (0201). Answers with the whole line as
// it is after the change: its payments in order and the new paid total.
export const POST = withCoupleEvent(
  async ({ eventId, params, body }) => {
    const item = await addBudgetPayment(eventId, params.id, {
      amount: body.amount,
      paid_on: body.paid_on || null,
      paid_by: body.paid_by?.trim() || null,
      note: body.note?.trim() || null,
    });
    return NextResponse.json(item);
  },
  { feature: "budget", params: idParams, body: budgetPaymentBody, fallbackError: "Не успеа додавањето на плаќањето." },
);
