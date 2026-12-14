import { headers } from "next/headers";
import { CoupleHeader } from "@/components/couple/CoupleHeader";
import { getCoupleNames } from "@/lib/couple/couple-names";
import { listCoupleSupportTickets } from "@/lib/couple/support";
import { SupportTicketPanel } from "@/components/support/SupportTicketPanel";

export const dynamic = "force-dynamic";

export default async function SupportPage() {
  const eventId = (await headers()).get("x-couple-event-id")!;
  const [tickets, coupleNames] = await Promise.all([listCoupleSupportTickets(eventId), getCoupleNames(eventId)]);
  return (
    <main>
      <div className="cs-page">
        <CoupleHeader coupleNames={coupleNames} title="Поддршка" subtitle="Пријавете проблем или прашање" />
        <SupportTicketPanel endpoint="/api/couple/support" initialTickets={tickets} requester="couple" />
      </div>
    </main>
  );
}
