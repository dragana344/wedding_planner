import { NextResponse } from "next/server";
import { withCoupleEvent } from "@/lib/api/handler";
import { listGreetingVideoFiles } from "@/lib/couple/keepsake/media";
import { attachmentDisposition } from "@/lib/couple/keepsake/names";
import { parseDownloadPin } from "@/lib/media/download-pin";
import { planZipParts, zipStream } from "@/lib/media/zip";
import { createServiceRoleClient } from "@/lib/supabase/service-role";

// C2: the visible video greetings, and only them, as a stored ZIP named by
// guest, streamed from Storage without buffering. Parts of ~200 MB like the
// album download (planZipParts); `before` pins the list so parts don't shift
// (lib/media/download-pin.ts). Hidden greetings stay out, as in the keepsake.
export const dynamic = "force-dynamic";
export const maxDuration = 300;

const INVALID_PART_ERROR = "Непостоечки дел од видео честитките.";

export const GET = withCoupleEvent(
  async ({ request, eventId }) => {
    const searchParams = new URL(request.url).searchParams;
    const part = Number(searchParams.get("part") ?? "1");
    const before = parseDownloadPin(searchParams);
    if (before === null) return NextResponse.json({ error: INVALID_PART_ERROR }, { status: 400 });
    const parts = planZipParts(await listGreetingVideoFiles(eventId, before));
    if (!Number.isInteger(part) || part < 1 || part > parts.length) {
      return NextResponse.json({ error: INVALID_PART_ERROR }, { status: 400 });
    }
    const entries = parts[part - 1].map((file) => ({ name: file.name, size: file.bytes, open: file.open }));
    const { data: event } = await createServiceRoleClient().from("events").select("event_date").eq("id", eventId).single();
    const date = event?.event_date ?? "";
    const base = `Видео честитки${date ? ` ${date}` : ""}`;
    const name = parts.length === 1 ? `${base}.zip` : `${base} - дел ${part} од ${parts.length}.zip`;
    return new Response(zipStream(entries), {
      headers: {
        "content-type": "application/zip",
        "content-disposition": attachmentDisposition(name, `video-chestitki-del-${part}.zip`),
        "cache-control": "no-store",
      },
    });
  },
  { fallbackError: "Не успеа преземањето на видео честитките." },
);
