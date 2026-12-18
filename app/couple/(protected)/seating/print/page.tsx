import { notFound } from "next/navigation";
import { PrintPlan } from "@/components/seating/print/PrintPlan";
import { TableQrCards } from "@/components/seating/print/TableQrCards";
import { LockedBanner } from "@/components/entitlements/LockedBanner";
import { printSerif } from "@/components/seating/print/font";
import { couplePrintData } from "@/lib/seating/print-data";
import { requestOrigin } from "@/lib/request-origin";
import { eventHasFeature } from "@/lib/entitlements/server";
import { couplePageAccess } from "@/lib/couple/page-access";
import { getEventSummary } from "@/lib/couple/dashboard";
import Link from "next/link";

export const dynamic = "force-dynamic";

/** The couple's own plan (their draft) and table QR cards, ready to print. */
export default async function CouplePrintPage({ searchParams }: { searchParams: Promise<{ view?: string }> }) {
  const { eventId } = await couplePageAccess();
  const [{ view }, summary, hasSeating] = await Promise.all([searchParams, getEventSummary(eventId), eventHasFeature(eventId, "seating")]);
  // A mini-event has no seating plan at all, like /couple/seating/[roomId].
  if (summary.seating_mode === "mini") notFound();
  if (!hasSeating) return <LockedBanner audience="couple" />;
  const data = await couplePrintData(eventId, await requestOrigin());
  if (view === "qr") {
    if (data.qrLocked) return <LockedBanner audience="couple" />;
    return <TableQrCards title={data.title} hint="Скенирај: каде седам, програма" cards={data.cards} fontClassName={printSerif.variable} backHref="/couple/seating/print" />;
  }
  return (
    <>
      <PrintPlan title={data.title} subtitle={data.subtitle} logoUrl={data.logoUrl} rooms={data.rooms} fontClassName={printSerif.variable} backHref="/couple" />
      {data.qrLocked ? null : (
        <p style={{ textAlign: "center", paddingBottom: 32 }} className="s3-no-print">
          <Link href="/couple/seating/print?view=qr">QR картички за масите →</Link>
        </p>
      )}
    </>
  );
}
