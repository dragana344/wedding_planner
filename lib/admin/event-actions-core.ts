import "server-only";
import { db, revalidatePathSafe, check, LIMIT_MSG } from "@/lib/admin/action-kit";
import { z } from "zod";
import type { AdminContext } from "@/lib/admin/guard";
import { FEATURES, featureDef, type FeatureKey } from "@/lib/entitlements/features";
import { regenerateEventPassword, generateRandomPassword } from "@/lib/venue/credentials";
import { coupleAccessEnd, coupleAccessUntil } from "@/lib/couple/access";
import { todayIn, isCalendarDate } from "@/lib/date";
import { resetOrganizerPasswordForVenue } from "@/lib/couple/organizers";

// Core logic for every event Server Action (task 3.5). Kept apart from
// app/admin/(panel)/events/actions.ts so it can be exercised directly from a
// DB test, without a Next.js request context (no headers()/cookies(), no
// "use server" boundary) — actions.ts just wraps each of these in
// adminAction (guard → validate → run → audit). Same split as
// lib/admin/venue-actions-core.ts (task 3.3) and lib/admin/plan-actions-
// core.ts (task 3.4).
//
// D2: this module never reads guest/couple planning tables — the couple-
// access actions below go entirely through RPCs (admin_unlock_couple_login,
// regenerate_event_password) rather than querying the couple credentials
// table directly (tests/security/admin-static.test.ts bans that table name
// anywhere under lib/admin).

const NOT_FOUND = "Настанот не постои.";
const DATA_ERASED = "Личните податоци на овој настан се избришани.";
const ORGANIZER_NOT_FOUND = "Организаторот не постои.";
/** Who the venue's notifications name for an organizer's password the platform reset. */
const SUPPORT_NAME = "Поддршка (Каде Си)";

const uuid = z.string().uuid();
const eventFeatureKey = z.enum(FEATURES.filter((f) => f.scope === "event").map((f) => f.key) as [FeatureKey, ...FeatureKey[]]);
const time = z
  .string()
  .regex(/^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/, "Неважечко време.")
  .nullable();

export const eventSchemas = {
  update: z.object({
    eventId: uuid,
    date: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/, "Неважечки датум.")
      .refine(isCalendarDate, "Неважечки датум: таков ден не постои во календарот."),
    startTime: time,
    endTime: time,
    status: z.enum(["preparation", "confirmed", "in_progress", "completed", "cancelled"]),
  }),
  saveOverride: z.object({
    eventId: uuid,
    featureKey: eventFeatureKey,
    enabled: z.boolean().nullable(),
    limitOverride: z.boolean(),
    limitValue: z.number().int(LIMIT_MSG).min(0, LIMIT_MSG).max(1_000_000, LIMIT_MSG).nullable(),
    note: z.string().max(1000, "Белешката е предолга.").nullable(),
  }),
  id: z.object({ eventId: uuid }),
  organizer: z.object({ eventId: uuid, organizerId: uuid }),
  // null removes the extension (back to 6 months after the event, or the
  // cancellation date).
  extendAccess: z.object({
    eventId: uuid,
    until: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/, "Неважечки датум.")
      .refine(isCalendarDate, "Неважечки датум: таков ден не постои во календарот.")
      .nullable(),
  }),
};

/**
 * Looks up the venue an event belongs to, for the audit row and for
 * revalidatePath — and, since it 404s a missing event, doubles as the
 * existence check every action below needs before touching anything else.
 */
async function venueOfOrThrow(eventId: string): Promise<string> {
  const { data, error } = await db().from("events").select("venue_id").eq("id", eventId).maybeSingle();
  if (error) throw error;
  if (!data) throw new Error(NOT_FOUND);
  return data.venue_id;
}

/** As venueOfOrThrow, for the couple's logins: after the erasure (0170) there is nothing left to sign in to. */
async function venueOfOpenEvent(eventId: string): Promise<string> {
  const { data, error } = await db().from("events").select("venue_id, personal_data_erased_at").eq("id", eventId).maybeSingle();
  if (error) throw error;
  if (!data) throw new Error(NOT_FOUND);
  if (data.personal_data_erased_at) throw new Error(DATA_ERASED);
  return data.venue_id;
}

export const eventActionCore = {
  // ctx (AdminContext) is required by every core function's shared shape —
  // adminAction always calls `run(input, ctx)` positionally — even where
  // this particular action has no use for it.
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  async update(i: z.infer<typeof eventSchemas.update>, _ctx: AdminContext) {
    const venueId = await venueOfOrThrow(i.eventId);
    // 0191: an event needs its start and end to hold its hall correctly. As
    // in the venue's own form, old events without them stay editable as long
    // as the date and hours are left alone.
    if (!i.startTime || !i.endTime) {
      const { data: current, error } = await db().from("events").select("event_date, start_time, end_time").eq("id", i.eventId).maybeSingle();
      if (error) throw error;
      const hhmm = (t: string | null | undefined) => t?.slice(0, 5) ?? null;
      if (current && (current.event_date !== i.date || hhmm(current.start_time) !== hhmm(i.startTime) || hhmm(current.end_time) !== hhmm(i.endTime))) {
        throw new Error("Внесете почеток и крај на настанот.");
      }
    }
    // .select("id") reads back what the update actually touched: besides the
    // not-found guard above, the row could in principle be deleted between
    // that lookup and this write, and this still surfaces a clear refusal
    // instead of a silent no-op.
    const rows = await check<{ id: string }[]>(
      db()
        .from("events")
        .update({ event_date: i.date, start_time: i.startTime, end_time: i.endTime, status: i.status })
        .eq("id", i.eventId)
        .select("id")
    );
    if (!rows || rows.length === 0) throw new Error(NOT_FOUND);
    revalidatePathSafe(`/admin/events/${i.eventId}`);
    return { data: null, audit: { action: "admin_event_updated", eventId: i.eventId, venueId, details: { status: i.status } } };
  },

  async saveOverride(i: z.infer<typeof eventSchemas.saveOverride>, ctx: AdminContext) {
    const venueId = await venueOfOrThrow(i.eventId);
    // Defensive server-side clamp, independent of the client: a switch
    // feature (e.g. "seating") has no limit of its own, so a limit override
    // for it is meaningless and must never reach the row or the audit trail
    // as if it were real, regardless of what the request body claims. Same
    // rule as venueActionCore.saveOverride (task 3.3).
    const isLimitFeature = featureDef(i.featureKey).kind === "limit";
    const limitOverride = isLimitFeature && i.limitOverride;
    const limitValue = limitOverride ? i.limitValue : null;

    if (i.enabled === null && !limitOverride) {
      await check(db().from("event_feature_overrides").delete().eq("event_id", i.eventId).eq("feature_key", i.featureKey));
    } else {
      await check(
        db()
          .from("event_feature_overrides")
          .upsert({
            event_id: i.eventId,
            feature_key: i.featureKey,
            enabled: i.enabled,
            limit_override: limitOverride,
            limit_value: limitValue,
            note: i.note,
            updated_at: new Date().toISOString(),
            updated_by: ctx.adminUserId,
          })
      );
    }
    revalidatePathSafe(`/admin/events/${i.eventId}`);
    return {
      data: null,
      audit: {
        action: "admin_event_override_saved",
        eventId: i.eventId,
        venueId,
        details: { feature: i.featureKey, enabled: i.enabled, limit_override: limitOverride, limit: limitValue },
      },
    };
  },

  // 0170: only the platform admin moves the couple's access end (and with it
  // the day the retention cron erases the event's personal data).
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  async extendCoupleAccess(i: z.infer<typeof eventSchemas.extendAccess>, _ctx: AdminContext) {
    if (i.until !== null && i.until < todayIn()) throw new Error("Датумот не може да биде во минатото.");
    if (i.until !== null && !isCalendarDate(i.until)) throw new Error("Неважечки датум: таков ден не постои во календарот.");
    const { data: event, error } = await db()
      .from("events")
      .select("venue_id, event_date, couple_access_until, couple_access_extended_until, personal_data_erased_at")
      .eq("id", i.eventId)
      .maybeSingle();
    if (error) throw error;
    if (!event) throw new Error(NOT_FOUND);
    if (event.personal_data_erased_at) throw new Error("Податоците на настанот се веќе избришани.");
    // The access end is never before the event itself (the couple keeps full
    // access until the event day).
    if (i.until !== null && i.until < event.event_date) throw new Error("Датумот не може да биде пред датумот на настанот.");
    const oldEnd = coupleAccessEnd(event.event_date, coupleAccessUntil(event));
    await check(db().from("events").update({ couple_access_extended_until: i.until }).eq("id", i.eventId));
    const newEnd = coupleAccessEnd(event.event_date, i.until ?? event.couple_access_until);
    revalidatePathSafe(`/admin/events/${i.eventId}`);
    return {
      data: { accessEnd: newEnd },
      audit: { action: "couple_access_extended", eventId: i.eventId, venueId: event.venue_id, details: { old_end: oldEnd, new_end: newEnd } },
    };
  },

  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  async unlockCouple(i: z.infer<typeof eventSchemas.id>, _ctx: AdminContext) {
    const venueId = await venueOfOpenEvent(i.eventId);
    await check(db().rpc("admin_unlock_couple_login", { p_event_id: i.eventId }));
    return { data: null, audit: { action: "admin_couple_login_unlocked", eventId: i.eventId, venueId } };
  },

  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  async regenerateCouplePassword(i: z.infer<typeof eventSchemas.id>, _ctx: AdminContext) {
    const venueId = await venueOfOpenEvent(i.eventId);
    const password = generateRandomPassword();
    // regenerate_event_password ends the SHARED login's open sessions (SEC-009;
    // 0225: organizers with their own login keep theirs) and refuses a retired
    // shared login (0228): reset an organizer's password instead.
    try {
      await regenerateEventPassword(i.eventId, password, db());
    } catch (err) {
      // P0001: the database's own sentence for the admin (the shared login is switched off).
      const { code, message } = err as { code?: string; message?: string };
      if (code === "P0001" && message) throw new Error(message);
      throw err;
    }
    // The password is returned once for the UI to show and never logged or
    // put in the audit row's `details` — only the fact that a reset happened.
    return { data: { password }, audit: { action: "admin_couple_password_regenerated", eventId: i.eventId, venueId } };
  },

  // 0217: each organizer has their own login; the admin resets it like the venue does.
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  async resetOrganizerPassword(i: z.infer<typeof eventSchemas.organizer>, _ctx: AdminContext) {
    const venueId = await venueOfOpenEvent(i.eventId);
    const password = generateRandomPassword();
    if (!(await resetOrganizerPasswordForVenue(i.eventId, i.organizerId, password, SUPPORT_NAME))) throw new Error(ORGANIZER_NOT_FOUND);
    revalidatePathSafe(`/admin/events/${i.eventId}`);
    return { data: { password }, audit: { action: "admin_organizer_password_reset", eventId: i.eventId, venueId, targetId: i.organizerId } };
  },
};
