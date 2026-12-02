import { NextResponse } from "next/server";
import { ALBUM_UPLOAD_ERROR, checkAlbumUploadLimits, photoUploadBody, withGuestAlbum } from "@/lib/media/guest-api";
import { createPhotoUpload } from "@/lib/media/photos";
import { clientIp } from "@/lib/security/rate-limit";

// C1 step 1: a signed upload for one guest photo. The photo goes straight
// from the browser to Storage (Vercel's 4.5 MB body limit), then ./confirm.
// A device's first upload start is also what sets its cookie (issueDevice).
export const POST = withGuestAlbum(
  async ({ request, params, body, album, device }) => {
    const limited = await checkAlbumUploadLimits("photo", { token: params.token, eventId: album.eventId, device, ip: clientIp(request) });
    if (limited) return limited;
    return NextResponse.json(await createPhotoUpload(album.eventId, body.bytes));
  },
  { feature: "photo_album", body: photoUploadBody, fallbackError: ALBUM_UPLOAD_ERROR, issueDevice: true },
);
