import { NextResponse } from "next/server";
import { ALBUM_RATE_LIMITS, withGuestAlbum } from "@/lib/media/guest-api";
import { uploaderDeviceHash } from "@/lib/media/device";
import { listOwnUploads } from "@/lib/media/photos";
import { checkRateLimit, clientIp, rateLimitedResponse } from "@/lib/security/rate-limit";

const PAGE = 60;

// "Вашите прикачени" (0200): the photos and videos this device added to the
// album, newest first — never anyone else's. The page calls it on load; a
// device without the cookie gets an empty list and no cookie (that comes with
// its first upload). No plan feature: what a guest added stays listable (and
// removable) for as long as the album link works.
export const GET = withGuestAlbum(
  async ({ request, params, album, device }) => {
    const limit = await checkRateLimit(ALBUM_RATE_LIMITS.mine, `${params.token}:${clientIp(request)}`);
    if (!limit.ok) return rateLimitedResponse(limit);
    const headers = { "Cache-Control": "private, no-store" };
    // No cookie: this device has added nothing yet.
    if (device.fresh) return NextResponse.json({ items: [], hasMore: false }, { headers });
    const before = new URL(request.url).searchParams.get("before");
    const valid = before && !Number.isNaN(Date.parse(before)) ? before : undefined;
    const items = await listOwnUploads(album.eventId, uploaderDeviceHash(album.eventId, device.id), { limit: PAGE + 1, before: valid });
    return NextResponse.json({ items: items.slice(0, PAGE), hasMore: items.length > PAGE }, { headers });
  },
  { fallbackError: "Не успеа вчитувањето на вашите прикачени." },
);
