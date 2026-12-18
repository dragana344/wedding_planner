import { randomUUID } from "crypto";
import { NextResponse } from "next/server";
import { z } from "zod";
import { requireManagerCaller } from "@/lib/venue/manager-caller";
import { MENU_PHOTO_BUCKET, acceptVenuePhotoUpload } from "@/lib/venue/photo-upload";
import { withPublic } from "@/lib/api/handler";
import { INVALID_JSON_ERROR } from "@/lib/api/schemas";

// The bucket's own limit (0040), as for the showcase photos.
const MENU_PHOTO_MAX_BYTES = 50 * 1024 * 1024;
const MENU_PHOTO_ERROR = "Датотеката не е поддржана слика. Изберете JPEG, PNG, WebP, GIF или AVIF до 50 MB.";

// Step 2 of a dish photo (manager only): the bytes must be a real image.
// Returns its path; saving the dish (PATCH /api/venue/menus/items/[id])
// attaches it and queues the old photo for deletion (0038).
export const POST = withPublic(
  async ({ request, body }) => {
    const who = await requireManagerCaller(request);
    if (who instanceof NextResponse) return who;
    const path = await acceptVenuePhotoUpload(who.venueId, body.path, {
      types: ["jpg", "png", "webp", "gif", "avif"],
      maxBytes: MENU_PHOTO_MAX_BYTES,
      refusedMessage: MENU_PHOTO_ERROR,
      finalPath: (extension) => `${who.venueId}/${randomUUID()}.${extension}`,
      bucket: MENU_PHOTO_BUCKET,
    });
    return NextResponse.json({ path });
  },
  {
    invalidJsonError: INVALID_JSON_ERROR,
    body: z.object({ path: z.string().min(1).max(200) }),
    fallbackError: "Не успеа прикачувањето на фотографијата. Обидете се повторно.",
  },
);
