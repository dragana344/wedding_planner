import { NextResponse } from "next/server";
import { ALBUM_RATE_LIMITS, OWN_UPLOAD_NOT_FOUND_ERROR, ownUploadParams, withGuestAlbum } from "@/lib/media/guest-api";
import { uploaderDeviceHash } from "@/lib/media/device";
import { deleteOwnUpload } from "@/lib/media/photos";
import { checkRateLimit, clientIp, rateLimitedResponse } from "@/lib/security/rate-limit";

// A guest deletes one of their own uploads (0200). Only a row of this album
// that this device added matches; anything else — another guest's, another
// album's, one the couple already deleted — is a 404 and changes nothing.
export const DELETE = withGuestAlbum(
  async ({ request, params, album, device }) => {
    const limit = await checkRateLimit(ALBUM_RATE_LIMITS.mine, `${params.token}:${clientIp(request)}`);
    if (!limit.ok) return rateLimitedResponse(limit);
    const removed = !device.fresh && (await deleteOwnUpload(album.eventId, uploaderDeviceHash(album.eventId, device.id), params.id));
    if (!removed) return NextResponse.json({ error: OWN_UPLOAD_NOT_FOUND_ERROR }, { status: 404 });
    return NextResponse.json({ ok: true });
  },
  { params: ownUploadParams, fallbackError: "Не успеа бришењето. Обидете се повторно." },
);
