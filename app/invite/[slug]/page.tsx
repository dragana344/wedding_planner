import type { Metadata } from "next";
import Link from "next/link";
import { cache } from "react";
import { notFound } from "next/navigation";
import { getInvitationBySlug, getInvitationPhotoUrl } from "@/lib/couple/invitations";
import { invitationForGuest, inviteeForClient } from "@/lib/couple/invitation-program";
import { getInviteeByToken } from "@/lib/couple/rsvp";
import { getSeatByToken } from "@/lib/couple/guest-page";
import { getInvitationGreetingState } from "@/lib/couple/invite-greetings";
import { getInvitationAlbumPath } from "@/lib/couple/invite-album";
import { getInvitationRsvpState } from "@/lib/couple/rsvp-window";
import { RSVP_EVENT_CANCELLED_MESSAGE, needsReconfirm } from "@/lib/rsvp-deadline";
import { FullInvitation } from "@/components/invite/FullInvitation";
import { getEventThemeIdBySlug } from "@/lib/couple/event-theme-server";
import { invitationPaletteFor } from "@/lib/couple/event-theme";

// One read per request, shared by the metadata and the page.
const loadInvitation = cache(getInvitationBySlug);
// 0180: the venue's deadline, the event's state and a moved date. If it can't
// be read the form stays as it was (the server still checks).
const loadRsvpState = cache((slug: string) => getInvitationRsvpState(slug).catch(() => null));

const MK_MONTHS = ["јануари", "февруари", "март", "април", "мај", "јуни", "јули", "август", "септември", "октомври", "ноември", "декември"];

// What a messaging app shows when the couple shares the link: the couple's
// names, the date and the venue, and their photo if they added one. Still
// kept out of search engines (COMP-004).
export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const robots = { index: false, follow: false };
  const { slug } = await params;
  const invitation = await loadInvitation(slug);
  if (!invitation) return { title: "Покана", robots };
  if ((await loadRsvpState(slug))?.phase === "cancelled") {
    const title = `Настанот е откажан: ${invitation.couple_names}`;
    return { title, description: RSVP_EVENT_CANCELLED_MESSAGE, robots, openGraph: { title, description: RSVP_EVENT_CANCELLED_MESSAGE, type: "website", locale: "mk_MK" } };
  }
  const [year, month, day] = invitation.event_date.split("-").map(Number);
  const when = `${day} ${MK_MONTHS[month - 1]} ${year}${invitation.start_time ? ` во ${invitation.start_time.slice(0, 5)}` : ""}`;
  const title = `Покана — ${invitation.couple_names}`;
  const description = `${when}, ${invitation.venue_name}. Отворете ја поканата и потврдете го вашето доаѓање.`;
  const photoUrl = getInvitationPhotoUrl(invitation.photo_path);
  return {
    title,
    description,
    robots,
    openGraph: { title, description, type: "website", locale: "mk_MK", ...(photoUrl ? { images: [photoUrl] } : {}) },
  };
}

export const dynamic = "force-dynamic";

export default async function PublicInvitationPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ g?: string | string[] }>;
}) {
  const { slug } = await params;
  const { g } = await searchParams;
  const invitation = await loadInvitation(slug);
  if (!invitation) notFound();

  // A1: `?g=<token>` is the guest's personal link. A wrong token, or one from
  // another event, just shows the shared invitation.
  const guestToken = typeof g === "string" ? g : undefined;
  const invitee = guestToken ? await getInviteeByToken(slug, guestToken) : null;
  // A15: the guest's own table on their personal page.
  const mySeat = invitee && guestToken ? await getSeatByToken(slug, guestToken) : undefined;
  // The four reads below don't depend on each other, so they are made
  // together once the guest is known (the greeting needs the guest). Each has
  // its own fallback, so none can fail the page, and the album one (it may
  // create the album's token) still waits for the guest and seat reads above.
  const [greeting, rsvpState, albumPath, eventTheme] = await Promise.all([
    // 0151: after the RSVP the guest can send the couple a greeting. If the
    // package can't be read, the invitation still works, just without it.
    getInvitationGreetingState(slug, invitee ? guestToken : undefined).catch(() => null),
    loadRsvpState(slug),
    // After a yes the guest sees a QR to the photo album (only if the package has one).
    getInvitationAlbumPath(slug).catch(() => null),
    // The couple's colour for the event (used below). If it can't be read the
    // invitation is as it was saved.
    getEventThemeIdBySlug(slug).catch(() => null),
  ]);
  // A personal-link guest hears about the moved date only if they had
  // answered before it moved; the shared link can't tell, so it tells everyone.
  const answeredBeforeMove =
    invitee && rsvpState?.postponedAt
      ? ["confirmed", "declined", "later"].includes(invitee.rsvpStatus) &&
        needsReconfirm("confirmed", invitee.answeredAt ?? null, rsvpState.postponedAt)
      : false;
  const rsvp = rsvpState
    ? {
        phase: rsvpState.phase,
        deadline: rsvpState.deadline,
        postponedTo: invitee ? (answeredBeforeMove ? rsvpState.postponedTo : null) : rsvpState.postponedTo,
        reconfirm: invitee ? needsReconfirm(invitee.rsvpStatus, invitee.answeredAt ?? null, rsvpState.postponedAt) : false,
      }
    : null;

  const photoUrl = getInvitationPhotoUrl(invitation.photo_path);

  // The couple's colour for the event recolours the invitation with the same
  // palette the editor offers, unless they chose a palette (or the design's own
  // colours) for the invitation itself. Not tied to a package: which parts are
  // premium is decided with the final packages. If the colour can't be read the
  // invitation is as it was saved.
  const shown = { ...invitation, palette_id: invitationPaletteFor(invitation.palette_id, eventTheme?.themeId) };

  return (
    <>
      <FullInvitation
        slug={slug}
        invitation={invitationForGuest(shown, invitee ? (invitee.attendance ?? "restaurant_only") : null)}
        photoUrl={photoUrl}
        invitee={invitee ? inviteeForClient(invitee) : null}
        guestToken={invitee ? guestToken : undefined}
        mySeat={mySeat}
        greeting={greeting}
        rsvp={rsvp}
        albumPath={albumPath}
      />
      {/* COMP-001: guests are data subjects too. */}
      <p style={{ textAlign: "center", fontSize: 12, padding: "16px 0 24px", margin: 0 }}>
        <Link href="/privacy" style={{ color: "#6b6357" }}>
          Политика за приватност
        </Link>
      </p>
    </>
  );
}
