import "server-only";
import { timingSafeEqual } from "crypto";
import { createServiceRoleClient } from "@/lib/supabase/service-role";
import { pseudonymize } from "@/lib/security/pseudonym";
import { getEventFeatures, eventHasFeature } from "@/lib/entitlements/server";
import { LOCKED_MESSAGE } from "@/lib/entitlements/features";
import { INVITE_TOKEN_RE } from "@/lib/couple/rsvp";
import { readRememberToken } from "@/lib/couple/rsvp-remember";
import { createGreeting, NAME_REQUIRED_ERROR } from "@/lib/media/greetings";
import { createVideoUpload } from "@/lib/media/videos";
import type { MediaUpload } from "@/lib/media/storage";
import { fitsVideoLength, videoSecondsLimit, videoTooLongError } from "@/lib/media/limits";
import { lookupInvitationEvent } from "@/lib/couple/invitation-slug";
import { isEventCancelled } from "@/lib/couple/rsvp-window";
import { RSVP_EVENT_CANCELLED_MESSAGE } from "@/lib/rsvp-deadline";

// Greetings sent back with the invitation (0151, and 0152's "before
// answering" relaxation): a guest can send the couple a message and a video
// whether or not they've answered the RSVP yet, and whatever they answer.
//   * On a personal link the `?g=` token names the guest: the greeting is
//     theirs, one per guest.
//   * On the shared link anyone can type any name, so a greeting is never
//     tied to a guest and never counts as theirs (T0.6, 2026-12-18). It belongs to the
//     RSVP answer this browser sent (one per answer; attachAnswerGreeting in
//     lib/couple/rsvp-answers.ts moves it to the guest the couple picks), or,
//     before any answer, only carries the typed name. The responses are the
//     same for every name, so they never tell who is on the list.

export const GREETING_ALREADY_SENT_ERROR = "Веќе испративте честитка. Ви благодариме!";
export const GREETING_ANSWER_FIRST_ERROR = "Прво одговорете на поканата, па испратете честитка.";
const TICKET_SECONDS = 24 * 60 * 60;

export type GreetingSender = { guestToken?: string | null; ticket?: string | null };

/** What the invitation offers: greetings at all, and how long a video may be (0 = no video, null = no limit). */
export type GreetingOptions = { enabled: boolean; videoSeconds: number | null };

function ticketSignature(eventId: string, body: string): string {
  return pseudonymize(`greeting-ticket:${eventId}`, body);
}

export function issueGreetingTicket(eventId: string, guestId: string, now = Date.now()): string {
  const body = `${guestId}.${Math.floor(now / 1000) + TICKET_SECONDS}`;
  return `${body}.${ticketSignature(eventId, body)}`;
}

/** A ticket for a pending answer (0180): "a.<answer id>.<expiry>.<signature>", never mistaken for a guest's. */
export function issueAnswerGreetingTicket(eventId: string, answerId: string, now = Date.now()): string {
  const body = `a.${answerId}.${Math.floor(now / 1000) + TICKET_SECONDS}`;
  return `${body}.${ticketSignature(eventId, body)}`;
}

/** The answer an answer ticket names, or null (malformed, expired, another event, or a guest ticket). */
export function readAnswerGreetingTicket(eventId: string, ticket: string, now = Date.now()): string | null {
  const match = /^a\.([0-9a-f-]{36})\.(\d{1,12})\.([0-9a-f]{64})$/.exec(ticket);
  if (!match) return null;
  const [, answerId, expires, signature] = match;
  if (Number(expires) * 1000 < now) return null;
  const expected = Buffer.from(ticketSignature(eventId, `a.${answerId}.${expires}`));
  const given = Buffer.from(signature);
  return given.length === expected.length && timingSafeEqual(given, expected) ? answerId : null;
}

/** A ticket that only carries the name typed on the shared link: "n.<name>.<expiry>.<signature>". */
export function issueNameGreetingTicket(eventId: string, fullName: string, now = Date.now()): string {
  const body = `n.${Buffer.from(fullName, "utf8").toString("base64url")}.${Math.floor(now / 1000) + TICKET_SECONDS}`;
  return `${body}.${ticketSignature(eventId, body)}`;
}

/** The name in a name ticket, or null (malformed, expired, another event, or another kind of ticket). */
export function readNameGreetingTicket(eventId: string, ticket: string, now = Date.now()): string | null {
  const match = /^n\.([A-Za-z0-9_-]{1,800})\.(\d{1,12})\.([0-9a-f]{64})$/.exec(ticket);
  if (!match) return null;
  const [, name, expires, signature] = match;
  if (Number(expires) * 1000 < now) return null;
  const expected = Buffer.from(ticketSignature(eventId, `n.${name}.${expires}`));
  const given = Buffer.from(signature);
  return given.length === expected.length && timingSafeEqual(given, expected) ? Buffer.from(name, "base64url").toString("utf8") : null;
}

/** The guest a ticket names, or null when it is malformed, expired or for another event. */
export function readGreetingTicket(eventId: string, ticket: string, now = Date.now()): string | null {
  const match = /^([0-9a-f-]{36})\.(\d{1,12})\.([0-9a-f]{64})$/.exec(ticket);
  if (!match) return null;
  const [, guestId, expires, signature] = match;
  if (Number(expires) * 1000 < now) return null;
  const expected = Buffer.from(ticketSignature(eventId, `${guestId}.${expires}`));
  const given = Buffer.from(signature);
  return given.length === expected.length && timingSafeEqual(given, expected) ? guestId : null;
}

export async function getGreetingOptions(eventId: string): Promise<GreetingOptions> {
  const features = await getEventFeatures(eventId);
  return {
    enabled: features.guest_greetings.enabled,
    videoSeconds: features.guest_greetings.enabled && features.video_greetings.enabled ? videoSecondsLimit(features.max_video_seconds) : 0,
  };
}

export async function hasGreeted(guestId: string): Promise<boolean> {
  const { count, error } = await createServiceRoleClient()
    .from("event_greetings")
    .select("id", { count: "exact", head: true })
    .eq("guest_id", guestId);
  if (error) throw error;
  return (count ?? 0) > 0;
}

/** Whether a greeting was already sent with this pending answer (one per answer, 0180). */
export async function answerHasGreeting(answerId: string): Promise<boolean> {
  const { count, error } = await createServiceRoleClient()
    .from("event_greetings")
    .select("id", { count: "exact", head: true })
    .eq("rsvp_answer_id", answerId);
  if (error) throw error;
  return (count ?? 0) > 0;
}

/** Who a greeting is from: a guest, an answer sent on the shared link, or only a typed name (neither id). */
type Sender = { eventId: string; guestId: string | null; answerId: string | null; fullName: string };

async function senderHasGreeted(sender: Sender): Promise<boolean> {
  if (sender.guestId) return hasGreeted(sender.guestId);
  return sender.answerId ? answerHasGreeting(sender.answerId) : false;
}

/**
 * The sender behind an answer ticket: once the couple themselves said whose
 * the answer is, that guest; otherwise the answer itself, also when a typed
 * name or phone matched a guest on its own (review_state "none").
 */
async function answerSender(eventId: string, answerId: string): Promise<Sender | null> {
  const client = createServiceRoleClient();
  const { data: answer, error } = await client
    .from("event_rsvp_answers")
    .select("id, full_name, guest_id, review_state")
    .eq("id", answerId)
    .eq("event_id", eventId)
    .maybeSingle();
  if (error) throw error;
  if (!answer) return null;
  if ((answer.review_state === "applied" || answer.review_state === "linked") && answer.guest_id) {
    const { data: guest, error: guestError } = await client.from("event_guests").select("id, full_name").eq("id", answer.guest_id).maybeSingle();
    if (guestError) throw guestError;
    if (guest) return { eventId, guestId: guest.id, answerId: null, fullName: guest.full_name };
  }
  return { eventId, guestId: null, answerId: answer.id, fullName: answer.full_name };
}

/** The guest behind a personal token or an RSVP ticket on this invitation; null when neither names one. */
export async function resolveGreetingSender(slug: string, who: GreetingSender): Promise<Sender | null> {
  const client = createServiceRoleClient();
  const { data: invitation, error } = await lookupInvitationEvent(slug);
  if (error) throw error;
  if (!invitation) return null;
  const eventId = invitation.event_id as string;

  let query = client.from("event_guests").select("id, full_name").eq("event_id", eventId);
  if (who.guestToken) {
    if (!INVITE_TOKEN_RE.test(who.guestToken)) return null;
    if (!(await eventHasFeature(eventId, "personal_invite_links"))) return null;
    query = query.eq("invite_token", who.guestToken);
  } else if (who.ticket) {
    const answerId = readAnswerGreetingTicket(eventId, who.ticket);
    if (answerId) return answerSender(eventId, answerId);
    const typedName = readNameGreetingTicket(eventId, who.ticket);
    if (typedName) return { eventId, guestId: null, answerId: null, fullName: typedName };
    const guestId = readGreetingTicket(eventId, who.ticket);
    if (!guestId) return null;
    query = query.eq("id", guestId);
  } else {
    return null;
  }
  const { data: guest, error: guestError } = await query.maybeSingle();
  if (guestError) throw guestError;
  return guest ? { eventId, guestId: guest.id, answerId: null, fullName: guest.full_name } : null;
}

async function senderFor(slug: string, who: GreetingSender): Promise<Sender & { options: GreetingOptions }> {
  const sender = await resolveGreetingSender(slug, who);
  if (!sender) throw new Error(GREETING_ANSWER_FIRST_ERROR);
  if (await isEventCancelled(sender.eventId)) throw new Error(RSVP_EVENT_CANCELLED_MESSAGE);
  const options = await getGreetingOptions(sender.eventId);
  if (!options.enabled) throw new Error(LOCKED_MESSAGE);
  if (await senderHasGreeted(sender)) throw new Error(GREETING_ALREADY_SENT_ERROR);
  return { ...sender, options };
}

/** A signed upload for the greeting's video, if the package allows a video of this length. */
export async function startInvitationGreetingVideo(
  slug: string,
  who: GreetingSender,
  video: { bytes: number; seconds?: number | null },
): Promise<MediaUpload> {
  const sender = await senderFor(slug, who);
  const limit = sender.options.videoSeconds;
  if (limit === 0) throw new Error(LOCKED_MESSAGE);
  if (!fitsVideoLength(limit, video.seconds)) throw new Error(videoTooLongError(limit!));
  return createVideoUpload(sender.eventId, video.bytes);
}

export async function sendInvitationGreeting(
  slug: string,
  who: GreetingSender,
  input: { message: string; videoPath?: string | null },
): Promise<{ id: string }> {
  const sender = await senderFor(slug, who);
  if (input.videoPath && sender.options.videoSeconds === 0) throw new Error(LOCKED_MESSAGE);
  const [firstName, ...rest] = sender.fullName.trim().split(/\s+/);
  try {
    return await createGreeting(sender.eventId, {
      firstName: firstName.slice(0, 60),
      lastName: rest.join(" ").slice(0, 60),
      message: input.message,
      videoPath: input.videoPath,
      guestId: sender.guestId,
      rsvpAnswerId: sender.answerId,
    });
  } catch (err) {
    // Two tabs sent at once: the unique index on guest_id (or rsvp_answer_id) let one through.
    if ((err as { code?: string }).code === "23505") throw new Error(GREETING_ALREADY_SENT_ERROR);
    throw err;
  }
}

/**
 * The shared link's way to open the greeting box before answering. A browser
 * that already answered (its signed `remember` token) continues as that
 * answer; anyone else only gets their typed name back in a ticket. The guest
 * list is never looked at for the name. Returns null for a blank name, an
 * unknown invitation, or an event without greetings.
 */
export async function identifyGreetingSender(
  slug: string,
  who: { fullName: string; remember?: string | null },
): Promise<{ ticket: string; sent: boolean } | null> {
  const name = who.fullName.trim().replace(/\s+/g, " ");
  if (!name) return null;
  const { data: invitation, error } = await lookupInvitationEvent(slug);
  if (error) throw error;
  if (!invitation) return null;
  const eventId = invitation.event_id as string;
  if (await isEventCancelled(eventId)) throw new Error(RSVP_EVENT_CANCELLED_MESSAGE);
  if (!(await getGreetingOptions(eventId)).enabled) return null;

  const answerId = await rememberedAnswerId(eventId, readRememberToken(eventId, who.remember));
  if (answerId) return { ticket: issueAnswerGreetingTicket(eventId, answerId), sent: await answerHasGreeting(answerId) };
  if (!name.includes(" ")) throw new Error(NAME_REQUIRED_ERROR);
  return { ticket: issueNameGreetingTicket(eventId, name), sent: false };
}

/** The shared-link answer this browser sent, if it is still there. Never another answer of the same guest: that one may be someone else's. */
async function rememberedAnswerId(eventId: string, rememberedId: string | null): Promise<string | null> {
  if (!rememberedId) return null;
  const { data, error } = await createServiceRoleClient()
    .from("event_rsvp_answers")
    .select("id")
    .eq("event_id", eventId)
    .eq("source", "shared")
    .eq("id", rememberedId)
    .maybeSingle<{ id: string }>();
  if (error) throw error;
  return data?.id ?? null;
}

/** What the invitation page shows: the event's options, and whether this personal-link guest already sent one. */
export type InvitationGreetingState = GreetingOptions & { sent: boolean };

export async function getInvitationGreetingState(slug: string, guestToken?: string): Promise<InvitationGreetingState | null> {
  const sender = guestToken ? await resolveGreetingSender(slug, { guestToken }) : null;
  let eventId = sender?.eventId;
  if (!eventId) {
    const { data, error } = await lookupInvitationEvent(slug);
    if (error) throw error;
    if (!data) return null;
    eventId = data.event_id as string;
  }
  const options = await getGreetingOptions(eventId);
  return { ...options, sent: sender && options.enabled ? await senderHasGreeted(sender) : false };
}
