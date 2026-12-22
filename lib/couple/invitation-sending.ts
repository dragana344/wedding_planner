import "server-only";
import { createServiceRoleClient } from "@/lib/supabase/service-role";
import { emailConfigured } from "@/lib/email";
import { sendEmailPatiently } from "@/lib/email-run";
import { errorFields, log } from "@/lib/log";
import { checkRateLimit, RATE_LIMITS, type RateLimitRefusal } from "@/lib/security/rate-limit";
import { GUEST_COLUMNS, toGuest, type Guest, type InvitationChannel } from "@/lib/couple/guests";
import { inviteMessage, personalInviteUrl } from "@/lib/couple/invite-share";

/**
 * A8/A9: record that the couple sent these guests the invitation (this
 * event's guests only).
 */
export async function markInvitationSent(
  eventId: string,
  guestIds: string[],
  channel: InvitationChannel,
): Promise<Guest[]> {
  if (guestIds.length === 0) return [];
  const client = createServiceRoleClient();
  const query = client
    .from("event_guests")
    .update({ invitation_sent_at: new Date().toISOString(), invitation_channel: channel })
    .eq("event_id", eventId)
    .in("id", guestIds);
  const { data, error } = await query.select(GUEST_COLUMNS);
  if (error) throw error;
  return (data as unknown as Parameters<typeof toGuest>[0][]).map(toGuest);
}

export type InvitationEmailResult = {
  sent: number;
  /** Had the invitation already, by any channel, so they were left alone. */
  already: number;
  /** No email address. */
  skipped: number;
  failed: number;
  /** The event may not send more for now: the guests after this point were not tried. */
  limited?: RateLimitRefusal;
};

/**
 * A9: emails each listed guest their personal invitation link through Resend.
 * Guests without an email are skipped (the couple sends those by
 * WhatsApp/Viber/SMS), and so are guests who already have the invitation,
 * unless the couple asked to `resend` it. `origin` is the site the link
 * points at.
 *
 * Each guest is noted as soon as their email leaves, so a run that is cut off
 * can simply be repeated: it goes on with the guests who are left. The one
 * email that left without being noted carries the same `onceKey` and is not
 * delivered again.
 */
export async function sendInvitationEmails(
  eventId: string,
  guestIds: string[],
  origin: string,
  resend = false,
): Promise<InvitationEmailResult> {
  if (!emailConfigured()) throw new Error("Праќањето email не е вклучено.");
  const client = createServiceRoleClient();

  const { data: invitation, error: invitationError } = await client
    .from("event_invitations")
    .select("public_slug")
    .eq("event_id", eventId)
    .maybeSingle();
  if (invitationError) throw invitationError;
  if (!invitation) throw new Error("Прво направете покана.");

  const { data: event, error: eventError } = await client
    .from("events")
    .select("couple_names, event_date, event_type, contact_email, venues(name)")
    .eq("id", eventId)
    .single();
  if (eventError) throw eventError;
  const venueName = (event.venues as unknown as { name: string } | null)?.name ?? "";

  const { data: guests, error } = await client
    .from("event_guests")
    .select("id, full_name, email, invite_token, invitation_sent_at")
    .eq("event_id", eventId)
    .in("id", guestIds);
  if (error) throw error;

  const result: InvitationEmailResult = { sent: 0, already: 0, skipped: 0, failed: 0 };
  for (const guest of guests) {
    if (!guest.email) {
      result.skipped++;
      continue;
    }
    if (guest.invitation_sent_at !== null && !resend) {
      result.already++;
      continue;
    }
    const limit = await checkRateLimit(RATE_LIMITS.invitationEmail, eventId);
    if (!limit.ok) return { ...result, limited: limit };

    const text = inviteMessage({
      guestName: guest.full_name,
      coupleNames: event.couple_names,
      eventDate: event.event_date,
      venueName,
      eventType: event.event_type,
      link: personalInviteUrl(origin, invitation.public_slug, guest.invite_token),
    });
    try {
      await sendEmailPatiently({
        to: guest.email,
        subject: `Покана: ${event.couple_names}`,
        text,
        replyTo: event.contact_email ?? undefined,
        // Only for the first time: a second one the couple asked for has to arrive.
        onceKey: guest.invitation_sent_at === null ? `invitation-${guest.id}` : undefined,
      });
    } catch (err) {
      result.failed++;
      // No address or link in the log: the token is the guest's credential.
      log("error", "invitation_email_failed", { event_id: eventId, guest_id: guest.id, error: err instanceof Error ? err.message : String(err) });
      continue;
    }
    result.sent++;
    try {
      await markInvitationSent(eventId, [guest.id], "email");
    } catch (err) {
      // The email is out, so it counts as sent; the next press finds the guest unmarked and is not delivered twice.
      log("error", "invitation_mark_failed", { event_id: eventId, guest_id: guest.id, ...errorFields(err) });
    }
  }
  return result;
}
