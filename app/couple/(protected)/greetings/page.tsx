import { headers } from "next/headers";
import { CoupleHeader } from "@/components/couple/CoupleHeader";
import { getCoupleNames } from "@/lib/couple/couple-names";
import { listGreetingVideoFiles } from "@/lib/couple/keepsake/media";
import { listGreetings } from "@/lib/media/greetings";
import { downloadPin } from "@/lib/media/download-pin";
import { planZipParts } from "@/lib/media/zip";
import { StepBar } from "@/components/couple/steps/StepBar";
import { StepIntro } from "@/components/couple/steps/StepIntro";
import { getStepFlow } from "@/lib/couple/step-flow-server";
import { GreetingsClient } from "@/components/couple/GreetingsClient";

export const dynamic = "force-dynamic";

export default async function GreetingsPage() {
  const eventId = (await headers()).get("x-couple-event-id")!;
  // The ZIP part links carry this moment, so each part is planned from the same videos.
  const before = downloadPin();
  const flow = await getStepFlow(eventId).catch(() => null);
  const [greetings, coupleNames, videos] = await Promise.all([
    listGreetings(eventId, { includeHidden: true }),
    getCoupleNames(eventId),
    listGreetingVideoFiles(eventId, before),
  ]);
  return (
    <main>
      <div className="cs-page">
        <CoupleHeader coupleNames={coupleNames} title="Видео честитки" subtitle="Честитки од вашите гости" />
        <StepIntro n={6} />
        <GreetingsClient
          initialGreetings={greetings}
          zip={{ count: videos.length, bytes: videos.reduce((n, v) => n + v.bytes, 0), parts: planZipParts(videos).length, before }}
        />
        {flow ? <StepBar n={6} flow={flow} /> : null}
      </div>
    </main>
  );
}
