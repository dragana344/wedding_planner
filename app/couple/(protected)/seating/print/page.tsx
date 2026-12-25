import { notFound } from "next/navigation";
import { PrintPlan } from "@/components/seating/print/PrintPlan";
import { TableQrCards } from "@/components/seating/print/TableQrCards";
import { LockedBanner } from "@/components/entitlements/LockedBanner";
import { printSerif } from "@/components/seating/print/font";
import { couplePrintData } from "@/lib/seating/print-data";
import { requestOrigin } from "@/lib/request-origin";
import { PRINT_QR_LOCKED_MESSAGE } from "@/lib/entitlements/features";
import { eventHasFeature } from "@/lib/entitlements/server";
import { couplePageAccess } from "@/lib/couple/page-access";
import { getEventSummary } from "@/lib/couple/dashboard";
import Link from "next/link";
import { CoupleHeader } from "@/components/couple/CoupleHeader";
import { Icon } from "@/components/venue/shell/Icon";

export const dynamic = "force-dynamic";

/** Nothing to print in this package: the notice on a page with a title and the way back. */
const lockedPage = (title: string, message: string, back: { href: string; label: string }) => (
  <main>
    <div className="cs-page">
      <CoupleHeader title={title} />
      <LockedBanner audience="couple" message={message} readable={false} />
      <Link href={back.href} className="back-link">
        <Icon name="left" size="sm" /> {back.label}
      </Link>
    </div>
  </main>
);

/** The couple's own plan (their draft) and table QR cards, ready to print. */
export default async function CouplePrintPage({ searchParams }: { searchParams: Promise<{ view?: string }> }) {
  const { eventId } = await couplePageAccess();
  const [{ view }, summary, hasSeating] = await Promise.all([searchParams, getEventSummary(eventId), eventHasFeature(eventId, "seating")]);
  // A mini-event has no seating plan at all, like /couple/seating/[roomId].
  if (summary.seating_mode === "mini") notFound();
  if (!hasSeating) return lockedPage("План на салата", "Планот на салата не е вклучен во вашиот пакет.", { href: "/couple", label: "Назад кон почетна" });
  const data = await couplePrintData(eventId, await requestOrigin());
  if (view === "qr") {
    if (data.qrLocked) return lockedPage("QR картички за масите", PRINT_QR_LOCKED_MESSAGE, { href: "/couple/seating/print", label: "Назад кон планот" });
    return <TableQrCards title={data.title} hint="Скенирај: каде седам, програма" cards={data.cards} fontClassName={printSerif.variable} backHref="/couple/seating/print" />;
  }
  return (
    <>
      <PrintPlan title={data.title} subtitle={data.subtitle} logoUrl={data.logoUrl} rooms={data.rooms} fontClassName={printSerif.variable} backHref="/couple" />
      {data.qrLocked ? null : (
        <p style={{ textAlign: "center", paddingBottom: 32 }} className="s3-no-print">
          <Link href="/couple/seating/print?view=qr" className="btn btn-ghost">
            QR картички за масите
          </Link>
        </p>
      )}
    </>
  );
}
