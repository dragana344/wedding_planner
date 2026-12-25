import { TableQrCards } from "@/components/seating/print/TableQrCards";
import Link from "next/link";
import { LockedBanner } from "@/components/entitlements/LockedBanner";
import { PRINT_QR_LOCKED_MESSAGE } from "@/lib/entitlements/features";
import { Icon } from "@/components/venue/shell/Icon";
import { printSerif } from "@/components/seating/print/font";
import { venuePrintData } from "@/lib/seating/print-data";
import { staffPrintAccess } from "../access";

export const dynamic = "force-dynamic";

export default async function VenuePrintQrPage({ params }: { params: Promise<{ eventId: string }> }) {
  const { eventId } = await params;
  const { supabase, origin } = await staffPrintAccess(eventId);
  const data = await venuePrintData(supabase, eventId, origin);
  if (data.qrLocked)
    return (
      <div className="wrap">
        <Link href="/venue/events" className="back-link">
          <Icon name="left" size="sm" /> Назад кон настани
        </Link>
        <LockedBanner audience="venue" message={PRINT_QR_LOCKED_MESSAGE} readable={false} />
      </div>
    );
  return (
    <TableQrCards title={data.title} hint="Скенирај: каде седам, програма" cards={data.cards} fontClassName={printSerif.variable} backHref="/venue/events" />
  );
}
