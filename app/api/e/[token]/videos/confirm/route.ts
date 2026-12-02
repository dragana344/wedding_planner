import { NextResponse } from "next/server";
import { ALBUM_UPLOAD_ERROR, videoConfirmBody, withGuestAlbum } from "@/lib/media/guest-api";
import { uploaderDeviceHash } from "@/lib/media/device";
import { confirmAlbumVideo } from "@/lib/media/videos";

// 0151: the uploaded video is checked (type, size, quota) and joins the album,
// linked to the guest's device (0200) for "Вашите прикачени". Confirming the
// same upload twice answers the same and adds nothing.
export const POST = withGuestAlbum(
  async ({ body, album, device }) =>
    NextResponse.json(
      await confirmAlbumVideo(album.eventId, {
        path: body.path,
        uploaderName: body.uploader_name,
        uploaderDevice: uploaderDeviceHash(album.eventId, device.id),
      }),
    ),
  { feature: ["photo_album", "max_video_seconds"], body: videoConfirmBody, fallbackError: ALBUM_UPLOAD_ERROR },
);
