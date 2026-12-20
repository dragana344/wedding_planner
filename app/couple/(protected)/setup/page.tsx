import { headers } from "next/headers";
import { getEventSummary } from "@/lib/couple/dashboard";
import { getEventFeatures } from "@/lib/entitlements/server";
import { getSetupProgress } from "@/lib/couple/setup";
import { SetupGuide } from "@/components/couple/SetupGuide";
import { CoupleHeader } from "@/components/couple/CoupleHeader";

export const dynamic = "force-dynamic";

export default async function CoupleSetupPage() {
  const eventId = (await headers()).get("x-couple-event-id")!;
  const [summary, features] = await Promise.all([getEventSummary(eventId), getEventFeatures(eventId)]);
  const progress = await getSetupProgress(summary, features);
  return (
    <main>
      <div className="wrap cs-page">
        <CoupleHeader title="Чекор по чекор" subtitle="Одете по ред или отворете кој чекор сакате" />
        <SetupGuide progress={progress} />
      </div>
    </main>
  );
}
