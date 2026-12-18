import { NextResponse } from "next/server";
import { requireManagerCaller } from "@/lib/venue/manager-caller";
import { MENU_PHOTO_BUCKET, createVenuePhotoUpload } from "@/lib/venue/photo-upload";
import { withPublic } from "@/lib/api/handler";

// Step 1 of a dish photo (manager only, like the dish itself): a one-time
// signed upload (lib/venue/photo-upload.ts). ./confirm checks the file.
export const POST = withPublic(
  async ({ request }) => {
    const who = await requireManagerCaller(request);
    if (who instanceof NextResponse) return who;
    return NextResponse.json(await createVenuePhotoUpload(who.venueId, MENU_PHOTO_BUCKET));
  },
  { fallbackError: "Не успеа прикачувањето на фотографијата. Обидете се повторно." },
);
