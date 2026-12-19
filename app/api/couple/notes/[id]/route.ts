import { NextResponse } from "next/server";
import { withCoupleEvent } from "@/lib/api/handler";
import { idParams, noteUpdateBody } from "@/lib/api/schemas";
import { refuseStale } from "@/lib/api/stale";
import { updateNote, deleteNote } from "@/lib/couple/notes";

export const PATCH = withCoupleEvent(
  ({ eventId, params, body }) =>
    // Group D decision 3: a save made from an older version gets a 409 with the note as it is now.
    refuseStale(async () => {
      const updated = await updateNote(eventId, params.id, { title: body.title || null, content: body.content ?? "" }, body.updated_at);
      return NextResponse.json(updated);
    }),
  { feature: "notes", params: idParams, body: noteUpdateBody, fallbackError: "Не успеа зачувувањето на белешката." },
);

export const DELETE = withCoupleEvent(
  ({ request, eventId, params }) =>
    // The same check as a save: a note someone changed meanwhile is not deleted unseen.
    refuseStale(async () => {
      await deleteNote(eventId, params.id, new URL(request.url).searchParams.get("updated_at"));
      return NextResponse.json({ ok: true });
    }),
  { feature: "notes", params: idParams, fallbackError: "Не успеа бришењето на белешката." },
);
