import { NextResponse } from "next/server";
import { z } from "zod";
import { withCoupleEvent } from "@/lib/api/handler";
import { idParams } from "@/lib/api/schemas";
import { confirmAgendaPhotoUpload } from "@/lib/couple/agenda-photo";

// D2 step 2: check the uploaded file is a real JPEG/PNG/WebP and attach it; answers with the updated item.
export const POST = withCoupleEvent(
  async ({ eventId, params, body }) => NextResponse.json(await confirmAgendaPhotoUpload(eventId, params.id, body.path)),
  {
    feature: "agenda",
    params: idParams,
    body: z.object({ path: z.string().min(1).max(200) }),
    fallbackError: "Не успеа прикачувањето на фотографијата.",
  },
);
