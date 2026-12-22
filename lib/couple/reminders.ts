import "server-only";
import { createServiceRoleClient } from "@/lib/supabase/service-role";
import { emailConfigured } from "@/lib/email";
import { EMAIL_GROUP, emailPace, emailQuotaUsedUp, sendEmailPatiently } from "@/lib/email-run";
import { errorFields, log } from "@/lib/log";
import { personalInviteUrl, reminderMessage } from "@/lib/couple/invite-share";
import { eventHasFeature } from "@/lib/entitlements/server";
import { todayIn, VENUE_TIME_ZONE } from "@/lib/date";
import { skopjeLocalToIso } from "@/lib/skopje-time";
import { selectAllPages } from "@/lib/list-bound";
import { reminderFingerprint } from "@/lib/couple/reminder-fingerprint";
import { getRsvpWindow } from "@/lib/couple/rsvp-window";

// A10: one reminder email per event to guests who said yes or "later".
// Default: 15 days before at 10:00 Skopje (0062 default_reminder_at); the
// couple can move it or switch it off. Sent by /api/cron/reminders.

/** The couple is told this many days before the reminder goes out (0216). */
export const REMINDER_HEADS_UP_DAYS = 3;
const DAY_MS = 86_400_000;

export type ReminderStatus = "scheduled" | "sending" | "sent" | "cancelled";

export interface Reminder {
  sendAt: string;
  status: ReminderStatus;
  /** No row yet: the default time applies. */
  isDefault: boolean;
  sentAt: string | null;
  sentCount: number;
  /**
   * The event's date changed since the couple last saved the reminder (0203):
   * "moved" — it moved by the same number of days; "reset" — that time had
   * already passed, so it is back on the default; "too_close" — even the
   * default time had passed, so it was switched off instead of going out at
   * once (0204; status "cancelled"); "moved_after_sent" — the reminder had
   * already gone out, so a second one with the new date waits for the
   * couple's decision (0219; status "cancelled"). Null: nothing to tell.
   */
  dateChange: "moved" | "reset" | "too_close" | "moved_after_sent" | null;
  /** The couple left this exact send time as it is (0216); false when there is no row yet. */
  confirmed: boolean;
}

export type ReminderNoticeKind = "heads_up" | "held" | "resend";
export interface ReminderNotice {
  kind: ReminderNoticeKind;
  /** ISO: when the reminder goes out (heads_up) or the time it was held at (held, resend). */
  sendAt: string;
  /** Only for "resend": the date moved after it was sent, or other details did (0223). */
  reason?: "date" | "details";
  /** Email can reach the couple; false until Resend is set up. */
  emailEnabled: boolean;
}

/**
 * What the couple should be told about the reminder right now, or null.
 * "held": the event's date moved so close that the reminder is not sent by
 * itself (0216/0204). "resend": the guests have out-of-date details — the
 * date moved after the reminder had been sent (reason "date", 0219), or other
 * details changed (reason "details", 0223: `detailsStale`, some guest was sent
 * a different version). "heads_up": it goes out within three days and the
 * couple has not confirmed this time. "Прати сега" makes no sense on the
 * event's day or later, so held and resend need the event strictly ahead.
 */
export function reminderNoticeFor(
  reminder: Reminder,
  ctx: { now: Date; eventDate: string; today: string; detailsStale?: boolean },
): Omit<ReminderNotice, "emailEnabled"> | null {
  if (ctx.eventDate < ctx.today) return null;
  const ahead = ctx.eventDate > ctx.today;
  if (ahead && reminder.status === "cancelled" && reminder.dateChange === "too_close") return { kind: "held", sendAt: reminder.sendAt };
  if (ahead && reminder.status === "cancelled" && reminder.dateChange === "moved_after_sent") return { kind: "resend", sendAt: reminder.sendAt, reason: "date" };
  if (ahead && reminder.status === "sent" && reminder.sentCount > 0 && ctx.detailsStale) return { kind: "resend", sendAt: reminder.sendAt, reason: "details" };
  if (reminder.status === "scheduled" && !reminder.confirmed) {
    const sendAt = new Date(reminder.sendAt).getTime();
    const now = ctx.now.getTime();
    if (now < sendAt && now >= sendAt - REMINDER_HEADS_UP_DAYS * DAY_MS) return { kind: "heads_up", sendAt: reminder.sendAt };
  }
  return null;
}

function inHeadsUpWindow(sendAt: string, now: Date): boolean {
  const t = new Date(sendAt).getTime();
  return now.getTime() < t && now.getTime() >= t - REMINDER_HEADS_UP_DAYS * DAY_MS;
}

const REMIND_STATUSES = ["confirmed", "later"];
// PDF p.12-13: the reminder goes to guests who got a digital invitation, not to
// ones the couple only typed in and keeps track of by hand. A typed guest who
// was sent the invitation, or answered through a link, does get it.
const REMIND_ORIGIN = "added_manually.eq.false,invitation_sent_at.not.is.null,rsvp_changed_via_link_at.not.is.null";

/** The note to show: "moved"/"reset" on a scheduled reminder, "too_close"/"moved_after_sent" on one the date change put on hold. */
function dateChangeOf(status: string, note: string | null): Reminder["dateChange"] {
  if (note === "too_close" || note === "moved_after_sent") return status === "cancelled" ? note : null;
  if (status !== "scheduled") return null;
  return note === "moved" || note === "reset" ? note : null;
}

export async function getReminder(eventId: string): Promise<Reminder> {
  const client = createServiceRoleClient();
  const { data: row, error } = await client
    .from("event_reminders")
    .select("send_at, status, sent_at, sent_count, date_change_note, confirmed_send_at")
    .eq("event_id", eventId)
    .maybeSingle();
  if (error) throw error;
  if (row) {
    return {
      sendAt: new Date(row.send_at).toISOString(),
      status: row.status as ReminderStatus,
      // A reminder the date change put back on the default (0203) reads as the default.
      isDefault: row.date_change_note === "reset",
      sentAt: row.sent_at,
      sentCount: row.sent_count,
      dateChange: dateChangeOf(row.status, row.date_change_note),
      confirmed: row.confirmed_send_at !== null && new Date(row.confirmed_send_at).getTime() === new Date(row.send_at).getTime(),
    };
  }
  const { data: event, error: eventError } = await client.from("events").select("event_date").eq("id", eventId).single();
  if (eventError) throw eventError;
  const { data: sendAt, error: defaultError } = await client.rpc("default_reminder_at", { p_event_date: event.event_date });
  if (defaultError) throw defaultError;
  return { sendAt: new Date(sendAt as string).toISOString(), status: "scheduled", isDefault: true, sentAt: null, sentCount: 0, dateChange: null, confirmed: false };
}

/** The couple moves the reminder or switches it off/on. */
export async function setReminder(eventId: string, input: { sendAt: string; enabled: boolean }, now: Date = new Date()): Promise<Reminder> {
  const current = await getReminder(eventId);
  if (current.status === "sent" || current.status === "sending") throw new Error(ALREADY_SENT);

  const client = createServiceRoleClient();
  // Switching the reminder off needs no valid time: close to the event the
  // default time has already passed, and the couple must still be able to
  // say "do not send".
  if (!input.enabled) {
    await saveReminder(eventId, current.sendAt, false, null, now);
    return getReminder(eventId);
  }

  const sendAt = new Date(input.sendAt);
  if (Number.isNaN(sendAt.getTime()) || sendAt <= now) throw new Error("Изберете време во иднина.");
  const { data: event, error: eventError } = await client.from("events").select("event_date").eq("id", eventId).single();
  if (eventError) throw eventError;
  // The event day starts at midnight on the Skopje wall clock (a clock change
  // in the days before it moves that instant, not the wall time).
  const eventDayStart = new Date(skopjeLocalToIso(`${event.event_date}T00:00`));
  if (sendAt >= eventDayStart) throw new Error("Потсетникот мора да е пред денот на настанот.");

  // A time chosen inside the heads-up window is itself the confirmation; one
  // chosen earlier still gets its heads-up when the window comes. When the
  // reminder had already gone out, reminder_save also clears the guests'
  // stamps (0219): everyone who said yes/maybe gets it again.
  await saveReminder(eventId, sendAt.toISOString(), true, inHeadsUpWindow(sendAt.toISOString(), now) ? sendAt.toISOString() : null, now);
  return getReminder(eventId);
}

const ALREADY_SENT = "Потсетникот е веќе испратен.";

/** reminder_save (0223): one transaction; false when the reminder is already sending or sent. */
async function saveReminder(eventId: string, sendAt: string, enabled: boolean, confirmedSendAt: string | null, now: Date): Promise<void> {
  const { data, error } = await createServiceRoleClient().rpc("reminder_save", {
    p_event_id: eventId,
    p_send_at: sendAt,
    p_enabled: enabled,
    p_confirmed_send_at: confirmedSendAt as string,
    p_now: now.toISOString(),
  });
  if (error) throw error;
  if (!data) throw new Error(ALREADY_SENT);
}

/**
 * "Прати сега": the couple sends the reminder that is on hold (the date moved
 * too close, 0216; or moved after it was sent, 0219) or, after it was sent,
 * the one whose details have changed (0223). It goes out on the next cron run
 * (by tomorrow at the latest). After an earlier send because of a date change,
 * every guest who said yes/maybe is reminded again; after a change of details,
 * the guests holding an out-of-date version are (and anyone not yet reminded).
 * On the event's day or later it makes no sense any more.
 */
export async function sendReminderNow(eventId: string, now: Date = new Date()): Promise<Reminder> {
  const client = createServiceRoleClient();
  const { data: event, error: eventError } = await client.from("events").select("event_date").eq("id", eventId).maybeSingle();
  if (eventError) throw eventError;
  if (event && (event.event_date as string) <= todayIn(VENUE_TIME_ZONE, now)) {
    throw new Error("Настанот е веќе денес - потсетник повеќе нема смисла.");
  }
  const content = await loadReminderContent(client, eventId);
  const { data: done, error } = await client.rpc("reminder_send_now", {
    p_event_id: eventId,
    p_now: now.toISOString(),
    p_fingerprint: content?.fingerprint,
  });
  if (error) throw error;
  if (!done) throw new Error("Нема потсетник што чека на одлука.");
  return getReminder(eventId);
}

type ServiceClient = ReturnType<typeof createServiceRoleClient>;

/** What the guests' reminder says (and the fingerprint of it, 0223). Null when the event is gone. */
async function loadReminderContent(client: ServiceClient, eventId: string) {
  const { data: event, error: eventError } = await client
    .from("events")
    .select("couple_names, event_date, event_type, contact_email, venues(name), event_invitations(public_slug)")
    .eq("id", eventId)
    .maybeSingle();
  if (eventError) throw eventError;
  if (!event) return null;
  const venueName = (event.venues as unknown as { name: string } | null)?.name ?? "";
  const invitation = event.event_invitations as unknown as { public_slug: string } | { public_slug: string }[] | null;
  const slug = Array.isArray(invitation) ? invitation[0]?.public_slug : invitation?.public_slug;
  // Guests are asked to choose a menu only when there is a choice to make.
  const { count: menuCount, error: menusError } = await client
    .from("event_menu_templates")
    .select("menu_template_id", { count: "exact", head: true })
    .eq("event_id", eventId);
  if (menusError) throw menusError;
  const fingerprint = reminderFingerprint({
    eventType: event.event_type,
    coupleNames: event.couple_names,
    eventDate: event.event_date,
    venueName,
    menuCount: menuCount ?? 0,
  });
  return { event, venueName, slug, menuCount: menuCount ?? 0, fingerprint };
}

/** Some guest who would get the reminder holds a version that differs from the current one (0223). */
async function hasOutOfDateGuests(client: ServiceClient, eventId: string, fingerprint: string): Promise<boolean> {
  const { data, error } = await client
    .from("event_guests")
    .select("id")
    .eq("event_id", eventId)
    .in("rsvp_status", REMIND_STATUSES)
    .or(REMIND_ORIGIN)
    .not("email", "is", null)
    .not("reminder_sent_for", "is", null)
    .neq("reminder_sent_for", fingerprint)
    .limit(1);
  if (error) throw error;
  return (data ?? []).length > 0;
}

/** The note for the couple's notifications and Гости page, or null. */
export async function getReminderNotice(eventId: string, now: Date = new Date()): Promise<ReminderNotice | null> {
  if (!(await eventHasFeature(eventId, "reminders"))) return null;
  const client = createServiceRoleClient();
  const { data: event, error } = await client
    .from("events")
    .select("event_date, status, personal_data_erased_at, created_at")
    .eq("id", eventId)
    .maybeSingle();
  if (error) throw error;
  if (!event || event.status === "cancelled" || event.personal_data_erased_at) return null;
  const { data: row, error: rowError } = await client.from("event_reminders").select("event_id").eq("event_id", eventId).maybeSingle();
  if (rowError) throw rowError;
  const reminder = await getReminder(eventId);
  // No row and the default time was already past when the event was booked: never sent, nothing to tell.
  if (!row && Date.parse(reminder.sendAt) < Date.parse(event.created_at as string)) return null;
  const today = todayIn(VENUE_TIME_ZONE, now);
  let detailsStale = false;
  if (reminder.status === "sent" && reminder.sentCount > 0 && (event.event_date as string) > today) {
    const content = await loadReminderContent(client, eventId);
    detailsStale = content ? await hasOutOfDateGuests(client, eventId, content.fingerprint) : false;
  }
  const notice = reminderNoticeFor(reminder, { now, eventDate: event.event_date as string, today, detailsStale });
  return notice ? { ...notice, emailEnabled: emailConfigured() } : null;
}

/**
 * "Остави како што е": inside the heads-up window the couple confirms the
 * current time. Outside it (or when switched off) nothing changes; once the
 * reminder is out there is nothing to confirm.
 */
export async function confirmReminder(eventId: string, now: Date = new Date()): Promise<Reminder> {
  const current = await getReminder(eventId);
  if (current.status === "sent" || current.status === "sending") throw new Error(ALREADY_SENT);
  if (current.status !== "scheduled" || !inHeadsUpWindow(current.sendAt, now)) return current;
  // reminder_confirm (0223): one guarded statement, so it never undoes a send that started meanwhile.
  const { error } = await createServiceRoleClient().rpc("reminder_confirm", { p_event_id: eventId, p_now: now.toISOString() });
  if (error) throw error;
  const after = await getReminder(eventId);
  if (after.status === "sent" || after.status === "sending") throw new Error(ALREADY_SENT);
  return after;
}

/**
 * Sends every reminder due at `now`. Each event is claimed first (only one
 * cron run sends it); each guest is stamped as they are emailed, so a run
 * that dies half way never emails anyone twice. Without email configured it
 * does nothing, so reminders go out once it is. An event whose package lacks
 * `reminders` is skipped without being claimed or marked sent, so it goes
 * out on a later run if the feature is switched on in time. One event's
 * failure is logged and marked (`error`) and the rest still go out; a claim it
 * leaves behind is taken over by a later run.
 *
 * `stopAt` (ms since the epoch): no email is started after it, so the run ends
 * by itself before the function is cut off. Whoever was not reached by then, or
 * when Resend's quota ran out, stays due and is reminded by the next run.
 */
export async function runDueReminders(now: Date, origin: string, stopAt: number = Infinity): Promise<ReminderRun[]> {
  if (!emailConfigured()) return [];
  const client = createServiceRoleClient();
  const { data, error } = await client.rpc("due_event_reminders", { p_now: now.toISOString() });
  if (error) throw error;
  const due = data as { event_id: string }[];

  const run: Run = { now, origin, turn: emailPace(), stopAt, stopped: null };
  const results: ReminderRun[] = [];
  let tried = 0;
  for (const { event_id: eventId } of due) {
    if (mustStop(run)) break;
    tried++;
    try {
      if (!(await eventHasFeature(eventId, "reminders"))) continue;
      // The claim checks again that the reminder is still due (0238): the couple may have moved it meanwhile.
      const { data: claimed, error: claimError } = await client.rpc("claim_event_reminder", { p_event_id: eventId, p_now: now.toISOString() });
      if (claimError) throw claimError;
      if (!claimed) continue;
      results.push({ eventId, ...(await sendEventReminder(eventId, run)) });
    } catch (err) {
      log("error", "event_reminder_failed", { event_id: eventId, ...errorFields(err) });
      results.push({ eventId, sent: 0, failed: 0, error: true });
    }
  }
  if (run.stopped) log("warn", "reminders_postponed", { reason: run.stopped, events_not_started: due.length - tried });
  return results;
}

/** What the events of one cron run share. `stopped`: why no further email may start. */
type Run = { now: Date; origin: string; turn: (count: number) => Promise<void>; stopAt: number; stopped: "time" | "quota" | null };

function mustStop(run: Run): boolean {
  if (run.stopped === null && Date.now() >= run.stopAt) run.stopped = "time";
  return run.stopped !== null;
}

/** One event's reminder in a cron run; `error`: it stopped before it could finish. */
export type ReminderRun = { eventId: string; sent: number; failed: number; error?: true };

async function sendEventReminder(eventId: string, run: Run): Promise<{ sent: number; failed: number }> {
  const { now, origin } = run;
  const client = createServiceRoleClient();
  const content = await loadReminderContent(client, eventId);
  if (!content) throw new Error("Настанот не постои.");
  const { event, venueName, slug, menuCount, fingerprint } = content;
  // Past the venue's deadline the form is closed: no link that asks for an answer.
  const closed = (await getRsvpWindow(eventId, now)).phase !== "open";

  // Guests to remind: not yet reminded, or reminded a version that differs from
  // this one (0223; a guest reminded before the fingerprint existed has none and
  // is never out of date). So a retry after the details changed reaches everyone.
  // Every candidate, page by page (the API returns at most 1000 rows).
  const candidates = await selectAllPages(
    (from, to) =>
      client
        .from("event_guests")
        .select("id, full_name, email, invite_token, reminder_sent_at, reminder_sent_for")
        .eq("event_id", eventId)
        .in("rsvp_status", REMIND_STATUSES)
        .or(REMIND_ORIGIN)
        .not("email", "is", null)
        .order("id")
        .range(from, to),
    "event_guests (reminder)",
  );
  const guests = candidates.filter((g) => g.reminder_sent_at === null || (g.reminder_sent_for !== null && g.reminder_sent_for !== fingerprint));

  async function remind(guest: (typeof guests)[number]): Promise<boolean> {
    const text = reminderMessage({
      guestName: guest.full_name,
      coupleNames: event.couple_names,
      eventDate: event.event_date,
      venueName,
      eventType: event.event_type,
      menuCount,
      link: slug ? personalInviteUrl(origin, slug, guest.invite_token) : null,
      closed,
    });
    try {
      await sendEmailPatiently({ to: guest.email!, subject: `Потсетник: ${event.couple_names}`, text, replyTo: event.contact_email ?? undefined });
    } catch (err) {
      if (emailQuotaUsedUp(err)) run.stopped = "quota";
      log("error", "reminder_email_failed", { event_id: eventId, guest_id: guest.id, error: err instanceof Error ? err.message : String(err) });
      // reminder_sent_at/for stay: the guest keeps what they had and is retried.
      await client.from("event_guests").update({ reminder_failed_at: now.toISOString() }).eq("id", guest.id);
      return false;
    }
    const { error } = await client
      .from("event_guests")
      .update({ reminder_sent_at: now.toISOString(), reminder_sent_for: fingerprint, reminder_failed_at: null })
      .eq("id", guest.id);
    if (error) log("error", "reminder_mark_failed", { event_id: eventId, guest_id: guest.id, ...errorFields(error) });
    return true;
  }

  let sent = 0;
  let failed = 0;
  // In small groups, not all at once: Resend refuses more than 10 requests a second.
  for (let i = 0; i < guests.length && !mustStop(run); i += EMAIL_GROUP) {
    const group = guests.slice(i, i + EMAIL_GROUP);
    await run.turn(group.length);
    for (const reminded of await Promise.all(group.map(remind))) {
      if (reminded) sent++;
      else failed++;
    }
  }

  // Guests whose email failed (provider outage, rate limit), or who were not
  // reached before the run had to stop, are still due (no stamp, or a stale
  // one), so putting the reminder back to "scheduled" makes the next run retry
  // exactly those guests (with the details as they are by then). Once the
  // event's day has come there is nothing left to remind anyone of, so it is
  // closed either way.
  const retry = sent < guests.length && event.event_date > todayIn(VENUE_TIME_ZONE, now);
  const { data: row } = await client.from("event_reminders").select("sent_count").eq("event_id", eventId).single();
  const { error: doneError } = await client
    .from("event_reminders")
    .update({
      status: retry ? "scheduled" : "sent",
      ...(retry ? {} : { sent_at: now.toISOString() }),
      sent_count: (row?.sent_count ?? 0) + sent,
      updated_at: now.toISOString(),
    })
    .eq("event_id", eventId);
  if (doneError) throw doneError;
  return { sent, failed };
}
