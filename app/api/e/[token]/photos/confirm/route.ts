import { NextResponse } from "next/server";
import { ALBUM_UPLOAD_ERROR, photoConfirmBody, withGuestAlbum } from "@/lib/media/guest-api";
import { uploaderDeviceHash } from "@/lib/media/device";
import { confirmPhotoUpload } from "@/lib/media/photos";

// C1 step 2: check the uploaded bytes, size and quota, then add the photo to
// the album. The guest has ticked the consent box (the schema requires it).
// The photo is linked to the guest's device (0200) for "Вашите прикачени".
// Confirming the same upload twice answers the same and adds nothing; nothing
// is counted against the upload limits here (the start was).
export const POST = withGuestAlbum(
  async ({ body, album, device }) =>
    NextResponse.json(
      await confirmPhotoUpload(album.eventId, {
        path: body.path,
        uploaderName: body.uploader_name,
        uploaderDevice: uploaderDeviceHash(album.eventId, device.id),
        width: body.width,
        height: body.height,
      }),
    ),
  { feature: "photo_album", body: photoConfirmBody, fallbackError: ALBUM_UPLOAD_ERROR },
);
