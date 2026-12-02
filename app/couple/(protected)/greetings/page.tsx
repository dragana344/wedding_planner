import { headers } from "next/headers";
import { CoupleHeader } from "@/components/couple/CoupleHeader";
import { getCoupleNames } from "@/lib/couple/couple-names";
import { listGreetings } from "@/lib/media/greetings";
import { GreetingsClient } from "@/components/couple/GreetingsClient";

export const dynamic = "force-dynamic";

export default async function GreetingsPage() {
  const eventId = (await headers()).get("x-couple-event-id")!;
  const [greetings, coupleNames] = await Promise.all([listGreetings(eventId, { includeHidden: true }), getCoupleNames(eventId)]);
  return (
    <main>
      <div className="cs-page">
        <CoupleHeader coupleNames={coupleNames} title="Честитки" subtitle="Честитки од вашите гости" />
      <GreetingsClient initialGreetings={greetings} />
      </div>
    </main>
  );
}
