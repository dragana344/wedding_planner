import { NextResponse } from "next/server";
import { withCoupleEvent } from "@/lib/api/handler";
import { subtaskParams, subtaskUpdateBody } from "@/lib/api/schemas";
import { refuseStale } from "@/lib/api/stale";
import { toggleSubtask, updateSubtask, deleteSubtask } from "@/lib/couple/checklist";

export const PATCH = withCoupleEvent(
  async ({ eventId, params, body }) => {
    if ("is_done" in body) {
      return NextResponse.json(await toggleSubtask(eventId, params.id, params.subtaskId, body.is_done));
    }
    // Group D decision 3: a rename from an older version gets a 409 with the subtask as it is now.
    return refuseStale(async () => NextResponse.json(await updateSubtask(eventId, params.id, params.subtaskId, body.title, body.updated_at)));
  },
  { feature: "checklist", params: subtaskParams, body: subtaskUpdateBody, fallbackError: "Не успеа ажурирањето на подзадачата." },
);

export const DELETE = withCoupleEvent(
  async ({ eventId, params }) => {
    await deleteSubtask(eventId, params.id, params.subtaskId);
    return NextResponse.json({ ok: true });
  },
  { feature: "checklist", params: subtaskParams, fallbackError: "Не успеа бришењето на подзадачата." },
);
