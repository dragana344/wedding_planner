import { headers } from "next/headers";
import { CoupleHeader } from "@/components/couple/CoupleHeader";
import { getEventThemeId } from "@/lib/couple/event-theme-server";
import { invitationPaletteFor } from "@/lib/couple/event-theme";
import { getInvitation, getInvitationPhotoUrlPrefix, getInvitationPreviewBase } from "@/lib/couple/invitations";
import { invitationForGuest } from "@/lib/couple/invitation-program";
import { getEventSummary } from "@/lib/couple/dashboard";
import { InvitationClient } from "@/components/couple/InvitationClient";
import { getEventFeatures } from "@/lib/entitlements/server";
import { getStepFlow } from "@/lib/couple/step-flow-server";
import { StepBar } from "@/components/couple/steps/StepBar";
import { StepIntro } from "@/components/couple/steps/StepIntro";

export const dynamic = "force-dynamic";

export default async function InvitationPage() {
  const eventId = (await headers()).get("x-couple-event-id")!;
  const [invitation, summary, features, previewBase] = await Promise.all([
    getInvitation(eventId),
    getEventSummary(eventId),
    getEventFeatures(eventId),
    // The live preview shows the real invitation page; if it cannot be read the editor still works, without it.
    getInvitationPreviewBase(eventId).catch(() => null),
  ]);
  const flow = await getStepFlow(eventId, summary);
  // The event's colour recolours the invitation, as the guests see it.
  const themePaletteId = invitationPaletteFor(null, await getEventThemeId(eventId).catch(() => null));
  return (
    <main>
      <div className="cs-page">
        <CoupleHeader
          coupleNames={summary.couple_names}
          title="Покана"
          subtitle="Создадете и споделете ја вашата покана"
        />
        <StepIntro n={2} />
        <InvitationClient
          initialInvitation={invitation}
          coupleNames={summary.couple_names}
          eventDate={summary.event_date}
          allTemplates={features.invitation_all_templates.enabled}
          photoEnabled={features.invitation_photo.enabled}
          previewBase={previewBase ? invitationForGuest(previewBase, null) : null}
          photoUrlPrefix={getInvitationPhotoUrlPrefix()}
          themePaletteId={themePaletteId}
        />
        <StepBar n={2} flow={flow} />
      </div>
    </main>
  );
}
