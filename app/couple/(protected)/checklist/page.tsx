import { headers } from "next/headers";
import { createServiceRoleClient } from "@/lib/supabase/service-role";
import { listChecklistItems, computeChecklistStats } from "@/lib/couple/checklist";
import { getStepFlow } from "@/lib/couple/step-flow-server";
import { StepBar } from "@/components/couple/steps/StepBar";
import { StepIntro } from "@/components/couple/steps/StepIntro";
import { ChecklistClient } from "@/components/couple/ChecklistClient";

export const dynamic = "force-dynamic";

export default async function ChecklistPage() {
  const eventId = (await headers()).get("x-couple-event-id")!;
  const [items, { data: event }] = await Promise.all([
    listChecklistItems(eventId),
    createServiceRoleClient().from("events").select("couple_names").eq("id", eventId).single(),
  ]);
  const stats = computeChecklistStats(items);
  const flow = await getStepFlow(eventId);
  return (
    <main>
      <div className="cs-page st-wrap-top">
        <StepIntro n={8} />
      </div>
      <ChecklistClient coupleNames={event?.couple_names ?? ""} initialItems={items} initialStats={stats} />
      <div className="cs-page st-wrap-bottom">
        <StepBar n={8} flow={flow} />
      </div>
    </main>
  );
}
