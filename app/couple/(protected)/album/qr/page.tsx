import { CoupleHeader } from "@/components/couple/CoupleHeader";
import { getOrCreateAlbumToken, readAlbumToken } from "@/lib/media/album";
import { getEventSummary } from "@/lib/couple/dashboard";
import { parsePrintDesign } from "@/lib/media/print-designs";
import { AlbumQrPrint } from "@/components/couple/AlbumQrPrint";
import { parsePrintOptions } from "@/lib/media/print-options";
import { LockedBanner } from "@/components/entitlements/LockedBanner";
import { eventHasFeature } from "@/lib/entitlements/server";
import { couplePageAccess } from "@/lib/couple/page-access";
import "@/components/couple/album-print.css";

export const dynamic = "force-dynamic";

export default async function AlbumQrPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { eventId, readOnly } = await couplePageAccess();
  const [params, summary, canPrintQr] = await Promise.all([searchParams, getEventSummary(eventId), eventHasFeature(eventId, "print_qr")]);
  const header = <CoupleHeader coupleNames={summary.couple_names} title="QR картички" subtitle="За масите или како постер" />;
  const token = !canPrintQr ? null : readOnly ? await readAlbumToken(eventId) : await getOrCreateAlbumToken(eventId);
  if (!token) {
    return (
      <main>
        <div className="cs-page">
          {header}
          {canPrintQr ? <p className="cs-card">Албумот не беше отворен пред настанот, па нема QR код за печатење.</p> : <LockedBanner audience="couple" />}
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
