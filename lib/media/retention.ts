import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createServiceRoleClient } from "@/lib/supabase/service-role";
import { eventEmailRecipients } from "@/lib/couple/reminder-heads-up";
import { addDaysToIso, todayIn, VENUE_TIME_ZONE } from "@/lib/date";
import { emailConfigured, sendEmail } from "@/lib/email";
import { recordAudit } from "@/lib/audit";
import { drainStorageCleanupQueue } from "@/lib/storage-cleanup";
import { errorFields, log } from "@/lib/log";
import { retentionDays } from "@/lib/media/limits";

// C6: guests' photos and greetings are kept for a number of days after the
// event, then deleted (rows first; the 0080 triggers queue the files). The
// couple is told five days before. The number of days is the event's package
// entitlement `photo_retention_days`; only an enabled feature with a positive
// limit purges (disabled, missing, null or 0 = kept forever). The sweep as a
// whole stays OFF until MEDIA_RETENTION_ENABLED=true: switching deletion of
// guests' photos on is the owner's decision (docs/production/RETENTION.md).

const NOTICE_DAYS = 5;

/** What will be deleted: a shared album (with its greetings), or the greetings of an event that never had one. */
export type RetainedMedia = "album" | "greetings";

/** Resolves `false` when the warning could not be sent at all (no email configured). */
export type RetentionNotify = (to: string, coupleNames: string, deleteOn: string, media: RetainedMedia) => Promise<void | boolean>;


/** "2019-03-04" → "04.03.2019" */
function shownDate(isoDate: string): string {
  const [y, m, d] = isoDate.split("-");
  return `${d}.${m}.${y}`;
}

/** The owner's switch for the whole sweep (RETENTION.md). */
export function mediaRetentionEnabled(): boolean {
  return process.env.MEDIA_RETENTION_ENABLED === "true";
}

/** Days to keep one event's album (null = forever), from its package. */
export type RetentionDaysFor = (eventId: string, venueId: string) => Promise<number | null>;

export const planRetentionDays: RetentionDaysFor = async (eventId, venueId) => {
  const { data, error } = await createServiceRoleClient().rpc("effective_features", { p_venue_id: venueId, p_event_id: eventId });
  if (error) throw error;
  const row = (data as { feature_key: string; enabled: boolean; limit_value: number | null }[] | null)?.find(
    (f) => f.feature_key === "photo_retention_days",
  );
  return retentionDays(row ? { enabled: row.enabled, limit: row.limit_value } : undefined);
};

const emailNotify: RetentionNotify = async (to, coupleNames, deleteOn, media) => {
  if (!emailConfigured()) return false;
  if (media === "greetings") {
    await sendEmail({
      to,
      subject: `Честитките од вашите гости ќе бидат избришани на ${deleteOn}`,
      text:
        `Почитувани ${coupleNames},\n\n` +
        `Честитките што ви ги испратија гостите ќе бидат трајно избришани на ${deleteOn}.\n` +
        `Зачувајте ги пред тоа: најавете се во вашиот панел и отворете „Честитки“.\n\n` +
        `Каде си?`,
    });
    return;
  }
  await sendEmail({
    to,
    subject: `Фотографиите од вашиот албум ќе бидат избришани на ${deleteOn}`,
    text:
      `Почитувани ${coupleNames},\n\n` +
      `Фотографиите и честитките што гостите ги споделија во вашиот албум ќе бидат трајно избришани на ${deleteOn}.\n` +
      `Преземете ги пред тоа: најавете се во вашиот панел, отворете „Албум“ и кликнете „Преземи ги сите“.\n\n` +
      `Каде си?`,
  });
};

type AlbumRow = {
  event_id: string;
  retention_notice_sent_at: string | null;
  events: { event_date: string; couple_names: string; venue_id: string } | null;
};

/** One event whose media the sweep looks at. */
type Candidate = { eventId: string; eventDate: string; coupleNames: string; venueId: string; noticeSentAt: string | null; media: RetainedMedia };

const PAGE = 500;

/**
 * Stamps the media as warned, right after the warning went out. The warning
 * always goes first (nothing is ever purged unwarned), so a stamp write that
 * fails would send the same warning again on the next run: a failed write is
 * tried again, three times in all, a moment apart.
 */
export async function stampRetentionNotice(
  client: SupabaseClient,
  eventId: string,
  now: Date,
  wait: (ms: number) => Promise<void> = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  media: RetainedMedia = "album",
): Promise<void> {
  const table = media === "album" ? "event_albums" : "event_greetings";
  for (let attempt = 1; ; attempt++) {
    const { error } = await client.from(table).update({ retention_notice_sent_at: now.toISOString() }).eq("event_id", eventId);
    if (!error) return;
    if (attempt >= 3) throw error;
    await wait(500 * attempt);
  }
}

const FIRST_ID = "00000000-0000-0000-0000-000000000000";

/** Every event up to `latestEventDate` with an album, then every one with greetings but no album, page by page. */
async function* retentionCandidates(client: SupabaseClient, latestEventDate: string): AsyncGenerator<Candidate> {
  for (let cursor = FIRST_ID; ; ) {
    const { data, error } = await client
      .from("event_albums")
      .select("event_id, retention_notice_sent_at, events!inner(event_date, couple_names, venue_id)")
      .lte("events.event_date", latestEventDate)
      .gt("event_id", cursor)
      .order("event_id")
      .limit(PAGE);
    if (error) throw error;
    const albums = (data ?? []) as unknown as AlbumRow[];
    for (const { event_id: eventId, retention_notice_sent_at: noticeSentAt, events: event } of albums) {
      if (event) yield { eventId, eventDate: event.event_date, coupleNames: event.couple_names, venueId: event.venue_id, noticeSentAt, media: "album" };
    }
    if (albums.length < PAGE) break;
    cursor = albums[albums.length - 1].event_id;
  }
  for (let cursor = FIRST_ID; ; ) {
    const { data, error } = await client.rpc("greetings_without_album", { p_latest_date: latestEventDate, p_after: cursor, p_limit: PAGE });
    if (error) throw error;
    const rows = (data ?? []) as { event_id: string; event_date: string; couple_names: string; venue_id: string; notice_sent_at: string | null }[];
    for (const r of rows) {
      yield { eventId: r.event_id, eventDate: r.event_date, coupleNames: r.couple_names, venueId: r.venue_id, noticeSentAt: r.notice_sent_at, media: "greetings" };
    }
    if (rows.length < PAGE) break;
    cursor = rows[rows.length - 1].event_id;
  }
}

/**
 * Warns the couple and the organizers with full access; true when at least
 * one warning really went out. Throws when every attempt failed, so the next
 * run tries again.
 */
async function warnOfDeletion(client: SupabaseClient, notify: RetentionNotify, event: Candidate, deleteOn: string): Promise<boolean> {
  let warned = false;
  let failure: unknown = null;
  for (const to of await eventEmailRecipients(client, event.eventId)) {
    try {
      if ((await notify(to, event.coupleNames, deleteOn, event.media)) !== false) warned = true;
    } catch (err) {
      failure = err;
      log("error", "media_retention_email_failed", { event_id: event.eventId, ...errorFields(err) });
    }
  }
  if (!warned && failure) throw failure;
  return warned;
}

/**
 * One pass over the albums (and the greetings of events without one) whose
 * deletion date is near or past. The couple is
 * always warned first, and the media go no earlier than NOTICE_DAYS after the
 * warning — so switching retention on (or shortening it, e.g. a package
 * change) never deletes an album without notice. A purged album's row goes
 * too: its guest link stops working and later passes no longer see it.
 *
 * Each event's period comes from its package (`daysFor`, default
 * `planRetentionDays`); `days` fixes one period for every event instead
 * (null = skip the run). Without `days`, the run is skipped unless `enabled`
 * (default: MEDIA_RETENTION_ENABLED) is true.
 */
export async function runMediaRetention(
  opts: { days?: number | null; daysFor?: RetentionDaysFor; enabled?: boolean; now?: Date; notify?: RetentionNotify } = {},
): Promise<{ skipped: true } | { noticed: number; purgedEvents: number; kept: number }> {
  const fixedDays = opts.days;
  if (fixedDays === null) return { skipped: true };
  if (fixedDays === undefined && !(opts.enabled ?? mediaRetentionEnabled())) return { skipped: true };
  const daysFor = opts.daysFor ?? planRetentionDays;
  const notify = opts.notify ?? emailNotify;
  const now = opts.now ?? new Date();
  const today = todayIn(VENUE_TIME_ZONE, now);
  const client = createServiceRoleClient();

  // Only events whose own deletion date is at most NOTICE_DAYS away can need
  // work; with per-event periods (0 days at the least) that is every event
  // up to NOTICE_DAYS from now.
  const latestEventDate = addDaysToIso(today, NOTICE_DAYS - (fixedDays ?? 0));
  let noticed = 0;
  /** Albums past their date that are kept because no warning could be sent. */
  let unwarned = 0;
  let purgedEvents = 0;
  let kept = 0;

  for await (const event of retentionCandidates(client, latestEventDate)) {
    const { eventId } = event;
    try {
      const days = fixedDays ?? (await daysFor(eventId, event.venueId));
      if (days === null) {
        kept += 1; // never purged under this package (logged once per run below)
        continue;
      }
      const deleteOn = addDaysToIso(event.eventDate, days);
      const soonest = addDaysToIso(today, NOTICE_DAYS);
      if (deleteOn > soonest) continue;

      if (!event.noticeSentAt) {
        const { data: usage } = await client.rpc("event_media_usage", { p_event_id: eventId });
        const row = (usage as { photo_count: number; greeting_count: number }[] | null)?.[0];
        if (!row || row.photo_count + row.greeting_count === 0) continue;
        // The couple is always warned first: with no address to write to, or
        // no way to send, the notice is not stamped and the media stay until a
        // warning can really go out.
        if (!(await warnOfDeletion(client, notify, event, shownDate(soonest)))) {
          unwarned += 1;
          continue;
        }
        await stampRetentionNotice(client, eventId, now, undefined, event.media);
        noticed += 1;
        continue;
      }

      const noticeDay = todayIn(VENUE_TIME_ZONE, new Date(event.noticeSentAt));
      if (today < deleteOn || today < addDaysToIso(noticeDay, NOTICE_DAYS)) continue;

      const photos = await client.from("event_photos").delete({ count: "exact" }).eq("event_id", eventId);
      if (photos.error) throw photos.error;
      const greetings = await client.from("event_greetings").delete({ count: "exact" }).eq("event_id", eventId);
      if (greetings.error) throw greetings.error;
      const closed = await client.from("event_albums").delete().eq("event_id", eventId);
      if (closed.error) throw closed.error;
      purgedEvents += 1;
      await recordAudit({
        action: "event_media_purged",
        actorType: "system",
        venueId: event.venueId,
        eventId,
        targetId: eventId,
        details: { photos: photos.count ?? 0, greetings: greetings.count ?? 0 },
      });
    } catch (err) {
      // One event's failure (e.g. the email provider) must not hold up the rest; retried next run.
      log("error", "media_retention_failed", { event_id: eventId, ...errorFields(err) });
    }
  }

  if (purgedEvents > 0) await drainStorageCleanupQueue().catch(() => {}); // the daily cron retries
  if (kept > 0) log("info", "media_retention_kept", { events: kept });
  if (unwarned > 0) log("warn", "media_retention_unwarned", { events: unwarned });
  return { noticed, purgedEvents, kept };
}
