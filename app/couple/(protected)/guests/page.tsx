import { headers } from "next/headers";
import { CoupleHeader } from "@/components/couple/CoupleHeader";
import { listGuests, getGuestStats } from "@/lib/couple/guests";
import { getEventSummary } from "@/lib/couple/dashboard";
import { getInvitation } from "@/lib/couple/invitations";
import { emailConfigured } from "@/lib/email";
import { GuestsClient } from "@/components/couple/GuestsClient";
import { CoOrganizersPanel } from "@/components/couple/guests/CoOrganizersPanel";
import { ReminderPanel } from "@/components/couple/guests/ReminderPanel";
import { getReminder } from "@/lib/couple/reminders";
import { listCoOrganizers } from "@/lib/couple/co-organizers";
import { COUPLE_ORGANIZER_SIDE_HEADER } from "@/lib/couple/session-verify";
import { getEventFeatures } from "@/lib/entitlements/server";
import { loadCoupleMarks } from "@/lib/couple/change-marks";
import { countPendingAnswers } from "@/lib/couple/rsvp-answers";
import { todayIn } from "@/lib/date";
import { coupleDeadlineText } from "@/lib/rsvp-deadline";

export const dynamic = "force-dynamic";

export default async function GuestsPage({ searchParams }: { searchParams: Promise<{ menu?: string }> }) {
  const { menu } = await searchParams;
  const requestHeaders = await headers();
  const eventId = requestHeaders.get("x-couple-event-id")!;
  // A12: set by proxy.ts for a co-organizer's session only.
  const sideHeader = requestHeaders.get(COUPLE_ORGANIZER_SIDE_HEADER);
  const organizerSide = sideHeader === "bride" || sideHeader === "groom" ? sideHeader : null;
  const [guests, stats, summary, invitation, reminder, features, newReplies, pendingAnswers] = await Promise.all([
    listGuests(eventId),
    getGuestStats(eventId),
    getEventSummary(eventId),
    getInvitation(eventId),
    getReminder(eventId),
    getEventFeatures(eventId),
    // "Ново" is a hint: the list works without it.
    loadCoupleMarks(eventId)
      .then((m) => m.newReplies)
      .catch((e) => {
        console.error("Could not load the new guest replies", e);
        return [];
      }),
    // 0179: the "Да се провери" count is a hint too; the inbox loads its own list.
    countPendingAnswers(eventId).catch((e) => {
      console.error("Could not count the answers to check", e);
      return 0;
    }),
  ]);
  const newGuestIds = [...new Set(newReplies.flatMap((r) => (r.guestId ? [r.guestId] : [])))];
  // Newest first; the box clears up to this one.
  const newestReplyAt = newReplies[0]?.at ?? null;
  // What the package includes (the routes refuse the rest; this only hides it).
  const sendingEnabled = features.personal_invite_links.enabled;
  const remindersEnabled = features.reminders.enabled;
  const coOrganizersEnabled = features.co_organizers.enabled && features.co_organizers.limit !== 0;
  const share = {
    slug: invitation?.public_slug ?? null,
    coupleNames: summary.couple_names,
    eventDate: summary.event_date,
    venueName: summary.venue_name,
    eventType: summary.event_type,
    emailEnabled: emailConfigured(),
    menuCount: stats.menus.length,
  };
  const coOrganizers =
    !organizerSide && coOrganizersEnabled && summary.event_type === "wedding" ? await listCoOrganizers(eventId) : null;
  return (
    <main>
      <div className="cs-page">
        <CoupleHeader coupleNames={summary.couple_names} title="Гости" subtitle="Список на гости и потврди" />
        <div style={{ display: "flex", flexDirection: "column", gap: 20 }}>
      <GuestsClient
        initialGuests={guests}
        initialStats={stats}
        eventType={summary.event_type}
        share={share}
        organizerSide={organizerSide}
        sendingEnabled={sendingEnabled}
        greetingsEnabled={features.guest_greetings.enabled}
        newGuestIds={newGuestIds}
        newestReplyAt={newestReplyAt}
        pendingAnswers={pendingAnswers}
        deadlineText={coupleDeadlineText({ deadline: summary.rsvp_deadline, eventDate: summary.event_date, status: summary.status, today: todayIn() })}
        // 0181: the home page's "Менијата се променети" warning links here.
        initialMenuFilter={menu === "none" ? "none" : ""}
      />
      {remindersEnabled ? <ReminderPanel initial={reminder} guests={guests} share={share} organizerSide={organizerSide} /> : null}
      {coOrganizers ? <CoOrganizersPanel initial={coOrganizers} /> : null}
        </div>
      </div>
    </main>
  );
}
