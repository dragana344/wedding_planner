import { NextResponse } from "next/server";
import { withCoupleEvent } from "@/lib/api/handler";
import { idParams } from "@/lib/api/schemas";
import { attachmentDisposition, safeFileName } from "@/lib/couple/keepsake/names";
import { getGreetingVideo, videoContentType } from "@/lib/media/greetings";
import { openObjectStream } from "@/lib/media/storage";

// C1: one greeting's video as a file. Storage URLs are cross-origin, so the
// browser ignores `download` on them; this same-origin route streams the file
// (no buffering) with Content-Disposition: attachment. Only this event's
// greetings match; a hidden one can still be downloaded by the couple.
// No `feature`: downloading what the couple already has keeps working.
export const dynamic = "force-dynamic";
export const maxDuration = 300;

export const GET = withCoupleEvent(
  async ({ eventId, params }) => {
    const video = await getGreetingVideo(eventId, params.id);
    if (!video) return NextResponse.json({ error: "Честитката нема видео." }, { status: 404 });
    const who = safeFileName(`${video.firstName} ${video.lastName}`, "Гостин");
    const stream = await openObjectStream(video.path);
    return new Response(stream, {
      headers: {
        "content-type": videoContentType(video.extension),
        "content-disposition": attachmentDisposition(`Видео честитка - ${who}.${video.extension}`, `video-chestitka.${video.extension}`),
        "cache-control": "no-store",
      },
    });
  },
  { params: idParams, fallbackError: "Не успеа преземањето на видеото." },
);
