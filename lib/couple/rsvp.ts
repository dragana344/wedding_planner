import "server-only";
import { eventAsksAllergies } from "@/lib/couple/rsvp-event-type";
import { createServiceRoleClient } from "@/lib/supabase/service-role";
import { recordAudit } from "@/lib/audit";
import { pseudonymize } from "@/lib/security/pseudonym";
import { decideSharedMatch } from "@/lib/couple/rsvp-match";
import { selectAllPages } from "@/lib/list-bound";
import { RSVP_NOT_FOUND_ERROR, RSVP_REQUIRED_ERROR } from "@/lib/api/schemas";
import { emailConfigured, sendEmail } from "@/lib/email";
import { log } from "@/lib/log";
import { STATUS_LABELS } from "@/lib/couple/guest-labels";
import { eventHasFeature } from "@/lib/entitlements/server";
import type { RsvpStatus } from "@/lib/couple/guests";
import type { MenuCounts } from "@/lib/couple/guest-menus";
import { exceedsInvited, type AnswerMatch } from "@/lib/couple/rsvp-answer-view";
import { applyAnswer, insertAnswer, prepareAnswer } from "@/lib/couple/rsvp-answers";
import { issueRememberToken, readRememberToken } from "@/lib/couple/rsvp-remember";
import { assertGuestCanAnswer } from "@/lib/couple/rsvp-window";
import { lookupInvitationEvent } from "@/lib/couple/invitation-slug";
import { eventEmailRecipients } from "@/lib/couple/reminder-heads-up";

export type RsvpAnswer = "confirmed" | "declined" | "later";

export interface RsvpInput {
  /** Required unless `guestToken` names the guest. */
  fullName?: string;
  /** The guest's personal invite token (`?g=` on their link, A1). */
  guestToken?: string;
  status: RsvpAnswer;
  partySize: number;
  /** Party details, kept only with a yes (A4, A5). */
  childrenCount?: number;
  /** How many of the party eat each of the event's menus (menu id -> count). */
  menuCounts?: MenuCounts;
  /** Of the children: how many eat no adult menu (0181). */
  noMealCount?: number;
  allergies?: string | null;
  /** Optional note to the couple, kept with any answer (A3). */
  comment?: string | null;
  /** Optional names of the people coming with the guest (0179). */
  householdNames?: (string | null)[] | null;
  /** Shared link only: an optional phone that helps find the guest. */
  phone?: string | null;
  /** Shared link only: this browser's token from an earlier applied answer. */
  remember?: string | null;
}

/** What a guest's own invitation page shows about them. */
export interface Invitee {
  fullName: string;
  rsvpStatus: string;
  partySize: number;
  childrenCount: number;
  menuCounts: MenuCounts;
  /** Children eating no adult menu (0181). */
  noMealCount?: number;
  allergies: string | null;
  rsvpComment: string | null;
  /** Names of the people coming with them, from their last answer (0179). */
  householdNames?: string[];
  /** 0211: which part of the day the guest is invited to; decides which agenda items the page shows. */
  attendance?: "all_day" | "restaurant_only";
  /**
   * When they last answered (0180): their newest answer, or for a guest the
   * couple marked themselves, when the guest was added. Compared with a
   * date change to ask a "yes" to confirm again.
   */
  answeredAt?: string | null;
}

/** Same shape the column check enforces (0060); anything else is not worth a query. */
export const INVITE_TOKEN_RE = /^[A-Za-z0-9_-]{22,64}$/;

/**
 * The guest behind a personal invite link, or null when the token is
 * malformed, unknown, or belongs to another event's guest (the page then
 * falls back to the generic invitation).
 */
export async function getInviteeByToken(slug: string, token: string): Promise<Invitee | null> {
  if (!INVITE_TOKEN_RE.test(token)) return null;
  const client = createServiceRoleClient();
  const { data: invitation, error: invitationError } = await lookupInvitationEvent(slug);
  if (invitationError) throw invitationError;
  if (!invitation) return null;
  // Without the package feature a ?g= link is just the shared invitation.
  if (!(await eventHasFeature(invitation.event_id, "personal_invite_links"))) return null;

  const { data: guest, error } = await client
    .from("event_guests")
    .select("full_name, rsvp_status, party_size, children_count, no_meal_count, id, allergies, rsvp_comment, household_names, rsvp_changed_via_link_at, created_at, attendance")
    .eq("event_id", invitation.event_id)
    .eq("invite_token", token)
    .maybeSingle();
  if (error) throw error;
  if (!guest) return null;
  const [{ data: counts, error: countsError }, { data: lastAnswer, error: lastAnswerError }] = await Promise.all([
    client.from("event_guest_menu_counts").select("menu_template_id, count").eq("guest_id", guest.id),
    client
      .from("event_rsvp_answers")
      .select("created_at")
      .eq("guest_id", guest.id)
      .in("review_state", ["none", "applied"])
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle(),
  ]);
  if (countsError) throw countsError;
  if (lastAnswerError) throw lastAnswerError;
  const answeredAt = [lastAnswer?.created_at, guest.rsvp_changed_via_link_at]
    .filter((t): t is string => Boolean(t))
    .sort((a, b) => new Date(b).getTime() - new Date(a).getTime())[0];
  return {
    fullName: guest.full_name,
    rsvpStatus: guest.rsvp_status,
    partySize: guest.party_size,
    childrenCount: guest.children_count,
    menuCounts: Object.fromEntries((counts ?? []).map((r) => [r.menu_template_id, r.count])),
    noMealCount: guest.no_meal_count ?? 0,
    allergies: guest.allergies,
    rsvpComment: guest.rsvp_comment,
    householdNames: (guest.household_names as string[] | null) ?? [],
    // Closed: an unknown value is "restaurant_only" (sees less).
    attendance: guest.attendance === "all_day" ? "all_day" : "restaurant_only",
    answeredAt: answeredAt ?? guest.created_at,
  };
}

/** Who submitted, for the audit trail only: a salted hash, never the raw IP (SEC-021). */
export interface RsvpRequester {
  ip?: string;
  requestId?: string | null;
}

/**
 * What became of an answer. `guestId` is null while it waits for the couple
 * ("Да се провери"); `remember` is the shared link's token for this browser,
 * naming the answer it just sent, whoever that turned out to be.
 */
export interface RsvpResult {
  eventId: string;
  guestId: string | null;
  /** The stored answer; for a pending one, what a greeting sent right after it is tied to (0180). */
  answerId: string | null;
  remember: string | null;
}

/**
 * Public RSVP entry point, reached from the invitation link (no couple
 * session — the slug itself is the access token). Every answer is kept in
 * event_rsvp_answers (0179) and applied through `applyAnswer`.
 *
 * A personal link's token names the guest directly; one from another event,
 * or an unknown one, is rejected. On the shared link `decideSharedMatch`
 * picks the guest: the one this browser remembers, the one with the typed
 * phone, or the one with exactly the typed name. Anything else — nobody on
 * the list named so, or unsure (namesakes, a match only across scripts,
 * phone and name pointing at different guests) — is stored for the couple to
 * resolve and changes nobody; it never adds a guest. The guest is thanked
 * the same way either way, and never told about other guests.
 *
 * On every link a yes for more people than were invited waits for the couple
 * too: one forwarded link must not change the kitchen's numbers by itself.
 */
export async function submitRsvpBySlug(slug: string, input: RsvpInput, requester: RsvpRequester = {}): Promise<RsvpResult> {
  const client = createServiceRoleClient();

  const { data: invitation, error: invitationError } = await client
    .from("event_invitations")
    .select("event_id, events(venue_id, event_type)")
    .eq("public_slug", slug)
    .maybeSingle();
  if (invitationError) throw invitationError;
  if (!invitation) throw new Error(RSVP_NOT_FOUND_ERROR);
  const eventId = invitation.event_id as string;

  const fullName = (input.fullName ?? "").trim();
  if (!input.guestToken && !fullName) throw new Error(RSVP_REQUIRED_ERROR);

  // 0180: after the venue's deadline, the event's day, or a cancellation the
  // guest's own form is closed — on every link. The couple can still record
  // an answer themselves (recordCoupleAnswer never comes here).
  await assertGuestCanAnswer(eventId);

  // Checked before anything is written (children, menus for 2+).
  const answer = await prepareAnswer(eventId, input);

  const eventInfo = invitation.events as unknown as { venue_id: string; event_type: string | null } | null;
  // A wedding invitation has no allergy question: whatever a client sends is dropped.
  const asksAllergies = eventAsksAllergies(eventInfo?.event_type);
  if (!asksAllergies) answer.allergies = null;
  const audit = (guestId: string | null, previousStatus: string | null, review = false) =>
    recordAudit({
      action: "public_rsvp",
      actorType: "guest",
      venueId: eventInfo?.venue_id ?? null,
      eventId,
      targetId: guestId,
      requestId: requester.requestId ?? null,
      details: {
        previous_status: previousStatus,
        new_status: answer.status,
        ...(review ? { review: true } : {}),
        requester: requester.ip ? pseudonymize(`rsvp:${eventId}`, requester.ip).slice(0, 16) : null,
      },
    });

  let target: { guestId: string; match: AnswerMatch };
  if (input.guestToken) {
    if (!INVITE_TOKEN_RE.test(input.guestToken)) throw new Error(RSVP_NOT_FOUND_ERROR);
    if (!(await eventHasFeature(eventId, "personal_invite_links"))) throw new Error(RSVP_NOT_FOUND_ERROR);
    const { data: guest, error } = await client
      .from("event_guests")
      .select("id")
      .eq("event_id", eventId)
      .eq("invite_token", input.guestToken)
      .maybeSingle();
    if (error) throw error;
    if (!guest) throw new Error(RSVP_NOT_FOUND_ERROR);
    target = { guestId: guest.id, match: "personal" };
  } else {
    // Every guest of the event, page by page (the API returns at most 1000 rows).
    const guests = await selectAllPages(
      (from, to) => client.from("event_guests").select("id, full_name, phone").eq("event_id", eventId).order("id").range(from, to),
      "event_guests (rsvp)",
    );
    const decision = decideSharedMatch(guests, {
      fullName,
      phone: input.phone,
      rememberedGuestId: await rememberedGuestId(eventId, readRememberToken(eventId, input.remember)),
    });
    // Unsure, or ("new") a name that is not on the list: the shared link never
    // adds a guest by itself — the organizers decide in "Да се провери".
    if (decision.kind !== "apply") {
      const answerId = await insertAnswer({
        eventId, guestId: null, source: "shared", fullName, phone: input.phone ?? null, answer,
        match: "review", reviewState: "pending", reviewReason: null, before: null, after: null,
      });
      await audit(null, null, true);
      return { eventId, guestId: null, answerId, remember: issueRememberToken(eventId, answerId) };
    }
    target = { guestId: decision.guestId, match: decision.match };
  }

  const shared = !input.guestToken;
  const { data: known, error: knownError } = await client
    .from("event_guests")
    .select("full_name, allergies, invited_party_size, party_size")
    .eq("id", target.guestId)
    .single();
  if (knownError) throw knownError; // a failed read must not wipe the couple's note

  if (exceedsInvited(answer, known)) {
    const answerId = await insertAnswer({
      eventId, guestId: target.guestId, source: shared ? "shared" : "personal", fullName: shared ? fullName : known.full_name,
      phone: shared ? (input.phone ?? null) : null, answer,
      match: target.match, reviewState: "pending", reviewReason: "over_invited", before: null, after: null,
    });
    await audit(target.guestId, null, true);
    return { eventId, guestId: null, answerId, remember: shared ? issueRememberToken(eventId, answerId) : null };
  }

  // The shared form starts empty (it doesn't know the guest yet), so an empty
  // field there is not "no allergy": a listed guest keeps the note already on
  // file. The personal link shows that note, so clearing it there counts, except
  // on a wedding, whose form has no allergy question at all.
  if ((shared || !asksAllergies) && !answer.allergies && answer.status === "confirmed") answer.allergies = known.allergies;

  // SEC-021: anyone with the link can answer for a listed guest (guests may
  // change their mind), so every change is recorded with what it replaced.
  // One transaction (0184): the answer and its row together.
  const applied = await applyAnswer(eventId, { guestId: target.guestId }, answer, {
    viaLink: true,
    phone: shared ? input.phone : null,
    record: { source: shared ? "shared" : "personal", fullName: shared ? fullName : null, phone: shared ? (input.phone ?? null) : null, match: target.match },
  });
  const answerId = applied.answerId;
  const previous = applied.before?.status ?? null;
  await audit(applied.guestId, previous);
  if (previous && ANSWERS.has(previous) && previous !== answer.status) {
    await notifyCoupleOfChange(eventId, applied.guestName, previous, answer.status, answer.comment);
  }
  return { eventId, guestId: applied.guestId, answerId, remember: shared && answerId ? issueRememberToken(eventId, answerId) : null };
}

/**
 * The guest a remembered answer belongs to: the one it was applied to, or the
 * one the couple picked for it. An id that is no answer of this event is
 * passed on as it is: browsers that answered before 2026-12-19 hold their
 * guest's id, and the caller accepts only a guest of the event.
 */
async function rememberedGuestId(eventId: string, rememberedId: string | null): Promise<string | null> {
  if (!rememberedId) return null;
  const { data: answer, error } = await createServiceRoleClient()
    .from("event_rsvp_answers")
    .select("guest_id, review_state")
    .eq("event_id", eventId)
    .eq("id", rememberedId)
    .maybeSingle();
  if (error) throw error;
  if (!answer) return rememberedId;
  return answer.review_state === "pending" || answer.review_state === "ignored" ? null : answer.guest_id;
}

/** Statuses a guest has actually answered with; a change from one of these is news to the couple. */
const ANSWERS = new Set(["confirmed", "declined", "later"]);

/**
 * A11: tells the couple and the organizers with full access that a guest
 * changed an earlier answer. Best effort: the guest's answer is already
 * saved, so a failed email is only logged.
 */
async function notifyCoupleOfChange(eventId: string, guestName: string, from: string, next: string, comment: string | null): Promise<void> {
  if (!emailConfigured()) return;
  const label = (s: string) => STATUS_LABELS[s as RsvpStatus] ?? s;
  const text =
    `${guestName} го смени одговорот на поканата: ${label(from)} → ${label(next)}.` +
    (comment ? `\nПорака: ${comment}` : "") +
    "\nДеталите се во листата на гости.";
  const failed = (err: unknown) => log("error", "rsvp_change_email_failed", { event_id: eventId, error: err instanceof Error ? err.message : String(err) });
  const recipients = await eventEmailRecipients(createServiceRoleClient(), eventId).catch((err) => {
    failed(err);
    return [];
  });
  await Promise.all(recipients.map((to) => sendEmail({ to, subject: `Промена на одговор: ${guestName}`, text }).catch(failed)));
}
