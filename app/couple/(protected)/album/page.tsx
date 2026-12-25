import { CoupleHeader } from "@/components/couple/CoupleHeader";
import { getOrCreateAlbumToken, getStorageUsage, readAlbumToken } from "@/lib/media/album";
import { listPhotoFiles, listPhotos } from "@/lib/media/photos";
import { planZipParts } from "@/lib/media/zip";
import { StepBar } from "@/components/couple/steps/StepBar";
import { StepIntro } from "@/components/couple/steps/StepIntro";
import { getStepFlow } from "@/lib/couple/step-flow-server";
import { AlbumClient } from "@/components/couple/AlbumClient";
import { downloadPin } from "@/lib/media/download-pin";
import { couplePageAccess } from "@/lib/couple/page-access";
import { eventHasFeature } from "@/lib/entitlements/server";

export const dynamic = "force-dynamic";

const PAGE = 60;

export default async function AlbumPage() {
  const { eventId, readOnly } = await couplePageAccess();
  // The ZIP part links carry this moment, so each part is planned from the same photos.
  const before = downloadPin();
  const flow = await getStepFlow(eventId).catch(() => null);
  const [token, photos, usage, files, canPrintQr] = await Promise.all([
    // Not in the package: guests could not add anything, so there is no link to hand out.
    eventHasFeature(eventId, "photo_album").then((on) => (!on ? null : readOnly ? readAlbumToken(eventId) : getOrCreateAlbumToken(eventId))),
    listPhotos(eventId, { includeHidden: true, limit: PAGE + 1 }),
    getStorageUsage(eventId),
    listPhotoFiles(eventId, before),
    eventHasFeature(eventId, "print_qr"),
  ]);

  return (
    <main>
      <div className="cs-page">
        <CoupleHeader title="Албум" subtitle="Фотографии и видеа од вашите гости" />
      <StepIntro n={7} />
      <AlbumClient
        initialPhotos={photos.slice(0, PAGE)}
        hasMore={photos.length > PAGE}
        usage={usage}
        zipParts={planZipParts(files).length}
        zipBefore={before}
        guestPath={token ? `/e/${token}` : null}
        canPrintQr={canPrintQr}
      />
      {flow ? <StepBar n={7} flow={flow} /> : null}
      </div>
    </main>
  );
}
