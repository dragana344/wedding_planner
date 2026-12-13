import { NextResponse } from "next/server";
import { withCoupleEvent } from "@/lib/api/handler";
import { idParams } from "@/lib/api/schemas";
import { attachmentDisposition, safeFileName } from "@/lib/couple/keepsake/names";
import { formatTime } from "@/lib/media/format";
import { getPhotoFile } from "@/lib/media/photos";
import { openObjectStream } from "@/lib/media/storage";

// One album photo or video as a file. The signed Storage URL is cross-origin,
// where browsers ignore `<a download>`, so this same-origin route streams the
// file with Content-Disposition: attachment (nothing buffered). Only this
// event's files match. No `feature`: downloading what the couple already has
// keeps working (as the ZIP does).
export const dynamic = "force-dynamic";
export const maxDuration = 300;

export const GET = withCoupleEvent(
  async ({ eventId, params }) => {
    const file = await getPhotoFile(eventId, params.id);
    if (!file) return NextResponse.json({ error: "Датотеката не е пронајдена." }, { status: 404 });
    const extension = file.path.slice(file.path.lastIndexOf(".") + 1);
    const kind = file.mime.startsWith("video/") ? "Видео" : "Фотографија";
    const who = safeFileName(file.uploaderName, "Гостин");
    const name = `${kind} - ${who} - ${formatTime(file.createdAt).replace(":", "")}.${extension}`;
    return new Response(await openObjectStream(file.path), {
      headers: {
        "content-type": file.mime,
        "content-disposition": attachmentDisposition(name, `album-${params.id}.${extension}`),
        "cache-control": "no-store",
      },
    });
  },
  { params: idParams, fallbackError: "Не успеа преземањето." },
);
