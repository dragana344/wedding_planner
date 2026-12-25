import Link from "next/link";
import { CoupleHeader } from "@/components/couple/CoupleHeader";
import { getOrCreateAlbumToken, readAlbumToken } from "@/lib/media/album";
import { getEventSummary } from "@/lib/couple/dashboard";
import { parsePrintDesign } from "@/lib/media/print-designs";
import { AlbumQrPrint } from "@/components/couple/AlbumQrPrint";
import { parsePrintOptions } from "@/lib/media/print-options";
import { LockedBanner } from "@/components/entitlements/LockedBanner";
import { PRINT_QR_LOCKED_MESSAGE } from "@/lib/entitlements/features";
import { eventHasFeature } from "@/lib/entitlements/server";
import { couplePageAccess } from "@/lib/couple/page-access";
import { Icon } from "@/components/venue/shell/Icon";
import "@/components/couple/album-print.css";

export const dynamic = "force-dynamic";

export default async function AlbumQrPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { eventId, readOnly } = await couplePageAccess();
  const [params, summary, canPrintQr, hasAlbum] = await Promise.all([
    searchParams,
    getEventSummary(eventId),
    eventHasFeature(eventId, "print_qr"),
    eventHasFeature(eventId, "photo_album"),
  ]);
  const header = <CoupleHeader title="QR картички" subtitle="За масите или како постер" />;
  const token = !canPrintQr || !hasAlbum ? null : readOnly ? await readAlbumToken(eventId) : await getOrCreateAlbumToken(eventId);
  if (!token) {
    return (
      <main>
        <div className="cs-page">
          {header}
          {/* Without the album itself the shell already shows the notice above the page. */}
          {!hasAlbum ? null : canPrintQr ? (
            <p className="s4-empty">Албумот не беше отворен пред настанот, па нема QR код за печатење.</p>
          ) : (
            <LockedBanner audience="couple" message={PRINT_QR_LOCKED_MESSAGE} readable={false} />
          )}
          <Link href="/couple/album" className="back-link">
            <Icon name="left" size="sm" /> Назад кон албумот
          </Link>
        </div>
      </main>
    );
  }
  return (
    <main>
      <div className="cs-page">
        {header}
      <AlbumQrPrint
        guestPath={`/e/${token}`}
        options={parsePrintOptions(params)}
        eventType={summary.event_type}
        design={parsePrintDesign(params, summary.event_type)}
      />
      </div>
    </main>
  );
}
