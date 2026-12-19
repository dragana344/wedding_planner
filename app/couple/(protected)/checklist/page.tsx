import { headers } from "next/headers";
import { listChecklistItems, computeChecklistStats } from "@/lib/couple/checklist";
import { getStepFlow } from "@/lib/couple/step-flow-server";
import { StepBar } from "@/components/couple/steps/StepBar";
import { ChecklistClient } from "@/components/couple/ChecklistClient";

export const dynamic = "force-dynamic";

export default async function ChecklistPage() {
  const eventId = (await headers()).get("x-couple-event-id")!;
  const items = await listChecklistItems(eventId);
  const stats = computeChecklistStats(items);
  const flow = await getStepFlow(eventId);
  return (
    <main>
      <ChecklistClient initialItems={items} initialStats={stats} />
      <div className="cs-page st-wrap-bottom">
        <StepBar n={8} flow={flow} />
      </div>
    </main>
  );
}
