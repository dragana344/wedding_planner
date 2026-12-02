import { NextResponse } from "next/server";
import { withCoupleEvent } from "@/lib/api/handler";
import { budgetItemUpdateBody, idParams } from "@/lib/api/schemas";
import { refuseStale } from "@/lib/api/stale";
import { updateBudgetItem, deleteBudgetItem } from "@/lib/couple/budget";

// What is paid is not edited here: it is the sum of the line's payments
// (./payments). A save made from an older version of the line gets a 409
// with the line as it is now.
export const PATCH = withCoupleEvent(
  ({ eventId, params, body }) =>
    refuseStale(async () => {
      const updated = await updateBudgetItem(
        eventId,
        params.id,
        {
          category: body.category,
          custom_label: body.custom_label || null,
          name: body.name,
          estimated_amount: body.estimated_amount ?? null,
          notes: body.notes || null,
        },
        body.updated_at,
      );
      return NextResponse.json(updated);
    }),
  { feature: "budget", params: idParams, body: budgetItemUpdateBody, fallbackError: "Не успеа ажурирањето на ставката." },
);

export const DELETE = withCoupleEvent(
  async ({ eventId, params }) => {
    await deleteBudgetItem(eventId, params.id);
    return NextResponse.json({ ok: true });
  },
  { feature: "budget", params: idParams, fallbackError: "Не успеа бришењето на ставката." },
);
