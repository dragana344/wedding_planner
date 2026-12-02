import { NextResponse } from "next/server";
import { ALBUM_UPLOAD_ERROR, checkAlbumUploadLimits, lockedResponse, videoUploadBody, withGuestAlbum } from "@/lib/media/guest-api";
import { getEventFeatures } from "@/lib/entitlements/server";
import { createVideoUpload } from "@/lib/media/videos";
import { fitsVideoLength, videoSecondsLimit, videoTooLongError } from "@/lib/media/limits";
import { clientIp } from "@/lib/security/rate-limit";

// 0151: a signed upload for a guest's video in the shared album (≤ 500 MB, and
// no longer than the package's max_video_seconds as the browser measured it).
// Confirmed through ./confirm. A device's first upload start is also what
// sets its cookie (issueDevice).
export const POST = withGuestAlbum(
  async ({ request, params, body, album, device }) => {
    const seconds = videoSecondsLimit((await getEventFeatures(album.eventId)).max_video_seconds);
    if (seconds === 0) return lockedResponse();
    if (!fitsVideoLength(seconds, body.seconds)) return NextResponse.json({ error: videoTooLongError(seconds!) }, { status: 400 });
    const limited = await checkAlbumUploadLimits("video", { token: params.token, eventId: album.eventId, device, ip: clientIp(request) });
    if (limited) return limited;
    return NextResponse.json(await createVideoUpload(album.eventId, body.bytes));
  },
  { feature: ["photo_album", "max_video_seconds"], body: videoUploadBody, fallbackError: ALBUM_UPLOAD_ERROR, issueDevice: true },
);
