import "server-only";
import { EARLY_DELETION_REASONS } from "@/lib/admin/early-deletion";
import { db, revalidatePathSafe, check } from "@/lib/admin/action-kit";
import { randomBytes } from "crypto";
import { z } from "zod";
import type { AdminContext } from "@/lib/admin/guard";
import { passwordResetRedirectTo } from "@/lib/admin/reset-redirect";
import { deleteVenueAccount } from "@/lib/privacy/erase";
import { FEATURE_KEYS, featureDef, type FeatureKey } from "@/lib/entitlements/features";
import { changeManagerPassword, markAdminPasswordReset } from "@/lib/venue/managers";
import { RETENTION_FACTS } from "@/lib/legal/facts";
import { MIN_PASSWORD_LENGTH, PASSWORD_LENGTH_ERROR } from "@/lib/security/password";
import { RESTRICTION_LEVELS } from "@/lib/venue/restriction";

// Core logic for every venue Server Action (task 3.3). Kept apart from
// app/admin/(panel)/venues/actions.ts so it can be exercised directly from a
// DB test, without a Next.js request context (no headers()/cookies(), no
// "use server" boundary) — actions.ts just wraps each of these in
// adminAction (guard → validate → run → audit).

const uuid = z.string().uuid();
/** 0172: "delete venue" schedules the deletion this many days later — the export window the terms/DPA state. */
export const VENUE_DELETION_DELAY_DAYS = RETENTION_FACTS.exportWindowAfterEndDays;
const featureKey = z.enum(FEATURE_KEYS as unknown as [string, ...string[]]);


/**
 * Refuses a staff action (sign-out) unless the
 * target user id is actually staff of this venue. Without this, an admin
 * form that only carries a raw user id could be pointed at an arbitrary
 * user's id (or the admin's own), acting on an account with no relation to
 * the venue being managed. Throws a plain Error (user-facing, per
 * lib/api/handler.ts's isUserFacingError) so adminAction relays it to the UI
 * unchanged instead of masking it as "Акцијата не успеа.".
 */
async function requireVenueStaff(venueId: string, userId: string): Promise<void> {
  const { data, error } = await db().from("venue_staff").select("user_id").eq("venue_id", venueId).eq("user_id", userId).maybeSingle();
  if (error) throw error;
  if (!data) throw new Error("Корисникот не е вработен во овој локал.");
}

/** Same reasoning as requireVenueStaff, for a manager id instead of a user id. */
async function requireVenueManager(venueId: string, managerId: string): Promise<void> {
  const { data, error } = await db().from("venue_managers").select("id").eq("venue_id", venueId).eq("id", managerId).maybeSingle();
  if (error) throw error;
  if (!data) throw new Error("Менаџерот не припаѓа на овој локал.");
}

/**
 * Updates the venue row and throws a user-facing error if the id matches no
 * row — `.select("id")` reads back what the update actually touched, so a
 * mistyped/raced/deleted venue id gets a clear refusal instead of a
 * silent no-op that the admin reads as success.
 */
async function updateVenueOrThrow(venueId: string, patch: Record<string, unknown>): Promise<void> {
  const rows = await check<{ id: string }[]>(db().from("venues").update(patch).eq("id", venueId).select("id"));
  if (!rows || rows.length === 0) throw new Error("Локалот не постои.");
}

export const VENUE_EMAIL_TAKEN_ERROR = "Веќе постои сметка со оваа е-пошта.";

/** 16 random characters (letters, digits, - and _), shown to the admin once. */
function initialPassword(): string {
  return randomBytes(12).toString("base64url");
}

const isoDate = z
  .string({ error: "Внесете датум." })
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Внесете датум.")
  .refine((d) => !Number.isNaN(Date.parse(`${d}T00:00:00Z`)) && new Date(`${d}T00:00:00Z`).toISOString().startsWith(d), "Внесете датум.");
const paymentFields = z.object({
  receivedOn: isoDate,
  amount: z
    .number({ error: "Внесете износ." })
    .positive("Износот мора да е поголем од 0.")
    .max(100_000_000, "Износот е преголем.")
    // n * 100 is not exact in floating point (4500.1 * 100 = 450010.00000000006):
    // a number has at most 2 decimals when it is the one its 2-decimal form reads back as.
    .refine((n) => Number(n.toFixed(2)) === n, "Износот може да има најмногу 2 децимали."),
  periodFrom: isoDate,
  periodTo: isoDate,
  note: z.string().trim().max(200, "Белешката може да има најмногу 200 знаци.").optional().default(""),
});
const PERIOD_ORDER_ERROR = { message: "Крајот на периодот не може да е пред почетокот.", path: ["periodTo"] };
const periodInOrder = (i: { periodFrom: string; periodTo: string }) => i.periodTo >= i.periodFrom;

export const venueSchemas = {
  create: z.object({
    venueName: z.string({ error: "Внесете име на локалот." }).trim().min(1, "Внесете име на локалот.").max(200, "Името е предолго."),
    ownerName: z.string({ error: "Внесете име на сопственикот." }).trim().min(1, "Внесете име на сопственикот.").max(100, "Името е предолго."),
    email: z.string({ error: "Внесете важечка е-пошта." }).trim().toLowerCase().email("Внесете важечка е-пошта.").max(320),
    phone: z.string().trim().max(50, "Телефонот е предолг.").optional(),
    planId: z.string({ error: "Изберете ниво." }).uuid("Изберете ниво."),
  }),
  rename: z.object({ venueId: uuid, name: z.string().trim().min(1, "Внесете име.").max(200) }),
  setPlan: z.object({ venueId: uuid, planId: uuid }),
  saveOverride: z.object({
    venueId: uuid,
    featureKey,
    enabled: z.boolean().nullable(),
    limitOverride: z.boolean(),
    limitValue: z
      .number()
      .int("Лимитот мора да е цел број од 0 до 1.000.000.")
      .min(0, "Лимитот мора да е цел број од 0 до 1.000.000.")
      .max(1_000_000, "Лимитот мора да е цел број од 0 до 1.000.000.")
      .nullable(),
    note: z.string().max(1000, "Белешката е предолга.").nullable(),
  }),
  staff: z.object({ venueId: uuid, userId: uuid }),
  // The admin types in whatever password the caller dictates over the
  // phone, rather than generating one — reading out a random string
  // character by character isn't practical (app owner's call).
  manager: z.object({
    venueId: uuid,
    managerId: uuid,
    newPassword: z
      .string({ error: PASSWORD_LENGTH_ERROR })
      .min(MIN_PASSWORD_LENGTH, PASSWORD_LENGTH_ERROR)
      .max(200, "Лозинката може да има најмногу 200 знаци."),
  }),
  // Decision 4: the level and the reason the venue sees. Read-only and
  // blocked need a reason; a warning without one shows the default text.
  setRestriction: z
    .object({
      venueId: uuid,
      level: z.enum(RESTRICTION_LEVELS, { error: "Изберете ниво." }),
      reason: z.string().trim().max(1000, "Причината е предолга.").optional().default(""),
    })
    .refine((i) => !(i.level === "read_only" || i.level === "blocked") || i.reason.length > 0, {
      message: "Внесете причина.",
      path: ["reason"],
    }),
  // Decision 1: billing is manual.
  // paidUntil is sent only when the admin changed it; absent = leave it as it
  // is (a payment may have moved it since the form was opened).
  setBilling: z.object({
    venueId: uuid,
    billingPeriod: z.enum(["monthly", "yearly"], { error: "Изберете период." }),
    paidUntil: isoDate.nullable().optional(),
  }),
  addPayment: paymentFields.extend({ venueId: uuid }).refine(periodInOrder, PERIOD_ORDER_ERROR),
  updatePayment: paymentFields.extend({ venueId: uuid, paymentId: uuid }).refine(periodInOrder, PERIOD_ORDER_ERROR),
  deletePayment: z.object({ venueId: uuid, paymentId: uuid }),
  remove: z.object({ venueId: uuid, confirmName: z.string(), reason: z.enum(EARLY_DELETION_REASONS).nullish() }),
  scheduleRemoval: z.object({ venueId: uuid, confirmName: z.string() }),
  cancelRemoval: z.object({ venueId: uuid }),
};

/** A payment's audit details: amounts and dates are fine, the note only by its length. */
function paymentAudit(i: { receivedOn: string; amount: number; periodFrom: string; periodTo: string; note: string }) {
  return { amount: i.amount, received_on: i.receivedOn, period_from: i.periodFrom, period_to: i.periodTo, note_length: i.note.length };
}

/** Reads the venue's name and deletion date; a missing venue is a user-facing refusal. */
async function venueForDeletion(venueId: string): Promise<{ name: string; deletion_scheduled_for: string | null }> {
  const venue = await check<{ name: string; deletion_scheduled_for: string | null } | null>(
    db().from("venues").select("name, deletion_scheduled_for").eq("id", venueId).maybeSingle()
  );
  if (!venue) throw new Error("Локалот не постои.");
  return venue;
}

export type CreatedVenue = {
  venueId: string;
  email: string;
  ownerName: string;
  /** The venue's sign-in password; it must be changed on the first login. */
  loginPassword: string;
  /** The owner's manager password (Поставки, owner-only actions). */
  ownerPassword: string;
  /** Whether the "set your password" email went out (email may not be set up). */
  emailSent: boolean;
};

export const venueActionCore = {
  // Public signup is closed (0173): the platform owner opens every venue
  // here. Same result as the old signup: an Auth user (email confirmed), the
  // venue on the chosen plan, its staff row and the owner's manager login
  // (provision_venue, 0175). The sign-in password carries
  // app_metadata.must_change_password, so the venue layout makes the owner
  // pick their own before anything else (lib/venue/onboarding.ts).
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  async create(i: z.infer<typeof venueSchemas.create>, _ctx: AdminContext) {
    const loginPassword = initialPassword();
    const ownerPassword = initialPassword();
    const { data, error } = await db().auth.admin.createUser({
      email: i.email,
      password: loginPassword,
      email_confirm: true,
      app_metadata: { must_change_password: true },
    });
    if (error) {
      const code = (error as { code?: string }).code;
      if (code === "email_exists" || code === "user_already_exists") throw new Error(VENUE_EMAIL_TAKEN_ERROR);
      throw error;
    }
    const userId = data.user.id;

    const { data: venueId, error: venueError } = await db().rpc("provision_venue", {
      p_user_id: userId,
      p_venue_name: i.venueName,
      p_owner_name: i.ownerName,
      p_owner_password: ownerPassword,
      p_address: null,
      p_room_names: [],
      p_phone: i.phone || null,
      p_plan_id: i.planId,
    });
    if (venueError) {
      await db().auth.admin.deleteUser(userId);
      throw venueError;
    }

    // Same link as "Заборавена лозинка?". Email may not be set up yet; the
    // admin still has the password on screen, so this never fails the action.
    let emailSent = false;
    try {
      const redirectTo = await passwordResetRedirectTo();
      const { error: resetError } = await db().auth.resetPasswordForEmail(i.email, redirectTo ? { redirectTo } : undefined);
      emailSent = !resetError;
    } catch {
      emailSent = false;
    }

    revalidatePathSafe("/admin/venues");
    const created: CreatedVenue = { venueId: venueId as string, email: i.email, ownerName: i.ownerName, loginPassword, ownerPassword, emailSent };
    return {
      data: created,
      audit: { action: "venue_created_by_admin", venueId: venueId as string, targetId: userId, details: { plan_id: i.planId, email_sent: emailSent } },
    };
  },

  // ctx (AdminContext) is required by every core function's shared shape —
  // adminAction always calls `run(input, ctx)` positionally (lib/admin/
  // actions.ts) — even where this particular action has no use for it.
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  async rename(i: z.infer<typeof venueSchemas.rename>, _ctx: AdminContext) {
    await updateVenueOrThrow(i.venueId, { name: i.name });
    // The name is in the lists, the filters and the events too.
    revalidatePathSafe("/admin", "layout");
    return { data: null, audit: { action: "admin_venue_renamed", venueId: i.venueId } };
  },

  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  async setPlan(i: z.infer<typeof venueSchemas.setPlan>, _ctx: AdminContext) {
    const before = await check<{ plan_id: string } | null>(db().from("venues").select("plan_id").eq("id", i.venueId).maybeSingle());
    if (!before) throw new Error("Локалот не постои.");
    await updateVenueOrThrow(i.venueId, { plan_id: i.planId }).catch((err: { code?: string }) => {
      // 23503: the plan was deleted meanwhile.
      if (err?.code === "23503") throw new Error("Нивото не постои.");
      throw err;
    });
    // The plans' venue counts change with it.
    revalidatePathSafe("/admin", "layout");
    return {
      data: null,
      audit: { action: "admin_venue_plan_changed", venueId: i.venueId, details: { plan_from: before.plan_id, plan_to: i.planId } },
    };
  },

  async saveOverride(i: z.infer<typeof venueSchemas.saveOverride>, ctx: AdminContext) {
    // Defensive server-side clamp, independent of the client: a switch
    // feature (e.g. "seating") has no limit of its own, so a limit override
    // for it is meaningless and must never reach the row or the audit trail
    // as if it were real, regardless of what the request body claims.
    const isLimitFeature = featureDef(i.featureKey as FeatureKey).kind === "limit";
    const limitOverride = isLimitFeature && i.limitOverride;
    const limitValue = limitOverride ? i.limitValue : null;

    if (i.enabled === null && !limitOverride) {
      await check(db().from("venue_feature_overrides").delete().eq("venue_id", i.venueId).eq("feature_key", i.featureKey));
    } else {
      await check(
        db()
          .from("venue_feature_overrides")
          .upsert({
            venue_id: i.venueId,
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
    revalidatePathSafe(`/admin/venues/${i.venueId}`);
    return {
      data: null,
      audit: {
        action: "admin_venue_override_saved",
        venueId: i.venueId,
        details: { feature: i.featureKey, enabled: i.enabled, limit_override: limitOverride, limit: limitValue },
      },
    };
  },

  // Decision 4: none / warning / read-only / blocked, with the reason the
  // venue sees. blocked_at/blocked_reason follow by trigger (0205).
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  async setRestriction(i: z.infer<typeof venueSchemas.setRestriction>, _ctx: AdminContext) {
    const before = await check<{ restriction: string } | null>(db().from("venues").select("restriction").eq("id", i.venueId).maybeSingle());
    if (!before) throw new Error("Локалот не постои.");
    const reason = i.level === "none" ? null : i.reason || null;
    await updateVenueOrThrow(i.venueId, { restriction: i.level, restriction_reason: reason });
    revalidatePathSafe(`/admin/venues/${i.venueId}`);
    revalidatePathSafe("/admin");
    // Never put the reason's own text in the audit row (constraints.md: no
    // free text in audit details) — only its length.
    return {
      data: null,
      audit: {
        action: "admin_venue_restriction_changed",
        venueId: i.venueId,
        details: { from: before.restriction, to: i.level, reason_length: reason?.length ?? 0 },
      },
    };
  },

  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  async setBilling(i: z.infer<typeof venueSchemas.setBilling>, _ctx: AdminContext) {
    const before = await check<{ billing_period: string; paid_until: string | null } | null>(
      db().from("venues").select("billing_period, paid_until").eq("id", i.venueId).maybeSingle()
    );
    if (!before) throw new Error("Локалот не постои.");
    const paidUntil = i.paidUntil === undefined ? before.paid_until : i.paidUntil;
    await updateVenueOrThrow(i.venueId, { billing_period: i.billingPeriod, ...(i.paidUntil === undefined ? {} : { paid_until: i.paidUntil }) });
    revalidatePathSafe(`/admin/venues/${i.venueId}`);
    revalidatePathSafe("/admin");
    return {
      data: null,
      audit: {
        action: "admin_venue_billing_updated",
        venueId: i.venueId,
        details: { period_from: before.billing_period, period_to: i.billingPeriod, paid_until_from: before.paid_until, paid_until_to: paidUntil },
      },
    };
  },

  // A payment whose period ends later moves paid_until (trigger, 0205).
  async addPayment(i: z.infer<typeof venueSchemas.addPayment>, ctx: AdminContext) {
    const row = await check<{ id: string } | null>(
      db()
        .from("venue_payments")
        .insert({
          venue_id: i.venueId,
          received_on: i.receivedOn,
          amount: i.amount,
          period_from: i.periodFrom,
          period_to: i.periodTo,
          note: i.note || null,
          created_by: ctx.adminUserId,
        })
        .select("id")
        .maybeSingle()
    ).catch((err: { code?: string }) => {
      // 23503: the venue is gone (deleted meanwhile, or a wrong id).
      if (err?.code === "23503") throw new Error("Локалот не постои.");
      throw err;
    });
    revalidatePathSafe(`/admin/venues/${i.venueId}`);
    revalidatePathSafe("/admin");
    return {
      data: { id: row!.id },
      audit: { action: "admin_venue_payment_added", venueId: i.venueId, targetId: row!.id, details: paymentAudit(i) },
    };
  },

  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  async updatePayment(i: z.infer<typeof venueSchemas.updatePayment>, _ctx: AdminContext) {
    const rows = await check<{ id: string }[]>(
      db()
        .from("venue_payments")
        .update({ received_on: i.receivedOn, amount: i.amount, period_from: i.periodFrom, period_to: i.periodTo, note: i.note || null })
        .eq("id", i.paymentId)
        .eq("venue_id", i.venueId)
        .select("id")
    );
    if (!rows || rows.length === 0) throw new Error("Плаќањето не постои.");
    revalidatePathSafe(`/admin/venues/${i.venueId}`);
    revalidatePathSafe("/admin");
    return { data: null, audit: { action: "admin_venue_payment_updated", venueId: i.venueId, targetId: i.paymentId, details: paymentAudit(i) } };
  },

  // When paid_until stood on this payment's period end, it falls back to the
  // latest end of the payments left (trigger, 0208).
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  async deletePayment(i: z.infer<typeof venueSchemas.deletePayment>, _ctx: AdminContext) {
    const rows = await check<{ amount: number; received_on: string; period_from: string; period_to: string }[]>(
      db()
        .from("venue_payments")
        .delete()
        .eq("id", i.paymentId)
        .eq("venue_id", i.venueId)
        .select("amount, received_on, period_from, period_to")
    );
    if (!rows || rows.length === 0) throw new Error("Плаќањето не постои.");
    const [gone] = rows;
    revalidatePathSafe(`/admin/venues/${i.venueId}`);
    revalidatePathSafe("/admin");
    return {
      data: null,
      audit: {
        action: "admin_venue_payment_deleted",
        venueId: i.venueId,
        targetId: i.paymentId,
        details: { amount: Number(gone.amount), received_on: gone.received_on, period_from: gone.period_from, period_to: gone.period_to },
      },
    };
  },

  // 0172: the admin's "delete venue" only schedules the deletion; the daily
  // retention cron deletes the venue once the date passes
  // (runScheduledVenueDeletions). Meanwhile the venue panel shows the date
  // and asks the venue to download its data.
  async scheduleRemoval(i: z.infer<typeof venueSchemas.scheduleRemoval>, ctx: AdminContext) {
    const venue = await venueForDeletion(i.venueId);
    if (venue.name !== i.confirmName) throw new Error("Внесете го точното име на локалот.");
    if (venue.deletion_scheduled_for) throw new Error("Бришењето е веќе закажано.");
    const scheduledFor = new Date(Date.now() + VENUE_DELETION_DELAY_DAYS * 24 * 60 * 60 * 1000).toISOString();
    await updateVenueOrThrow(i.venueId, { deletion_scheduled_for: scheduledFor, deletion_scheduled_by: ctx.adminUserId });
    revalidatePathSafe(`/admin/venues/${i.venueId}`);
    return {
      data: { scheduledFor },
      audit: { action: "venue_deletion_scheduled", venueId: i.venueId, details: { scheduled_for: scheduledFor } },
    };
  },

  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  async cancelRemoval(i: z.infer<typeof venueSchemas.cancelRemoval>, _ctx: AdminContext) {
    const venue = await venueForDeletion(i.venueId);
    if (!venue.deletion_scheduled_for) throw new Error("Бришењето не е закажано.");
    await updateVenueOrThrow(i.venueId, { deletion_scheduled_for: null, deletion_scheduled_by: null });
    revalidatePathSafe(`/admin/venues/${i.venueId}`);
    return {
      data: null,
      audit: { action: "venue_deletion_cancelled", venueId: i.venueId, details: { scheduled_for: venue.deletion_scheduled_for } },
    };
  },

  // "Избриши веднаш": only once a deletion is already scheduled (so the
  // venue was told), and behind the same typed-name confirmation. Before the
  // scheduled date it also needs one of the allowed reasons, kept in the
  // audit log.
  async remove(i: z.infer<typeof venueSchemas.remove>, ctx: AdminContext) {
    const venue = await venueForDeletion(i.venueId);
    if (venue.name !== i.confirmName) throw new Error("Внесете го точното име на локалот.");
    if (!venue.deletion_scheduled_for) throw new Error("Прво закажете го бришењето.");
    const early = new Date(venue.deletion_scheduled_for).getTime() > Date.now();
    if (early && !i.reason) throw new Error(`Рокот од ${VENUE_DELETION_DELAY_DAYS} дена не е поминат. Изберете причина за бришење пред рокот.`);
    const deleted = await deleteVenueAccount(i.venueId, { actorId: ctx.adminUserId, requestId: ctx.requestId });
    if (!deleted) throw new Error("Локалот не постои.");
    revalidatePathSafe("/admin", "layout");
    // No top-level venueId: the row is gone by the time this audit entry is
    // written (audit_log has no FK to venues, so this is only a style
    // choice — deleteVenueAccount already wrote its own audit row for the
    // deletion itself; this one records *who* (the admin) asked for it).
    return { data: null, audit: { action: "admin_venue_deleted", details: { venue_id: i.venueId, immediate: true, ...(early ? { early_reason: i.reason, scheduled_for: venue.deletion_scheduled_for } : {}) } } };
  },

  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  async staffSignOut(i: z.infer<typeof venueSchemas.staff>, _ctx: AdminContext) {
    await requireVenueStaff(i.venueId, i.userId);
    await check(db().rpc("admin_sign_out_user", { p_user_id: i.userId }));
    revalidatePathSafe(`/admin/venues/${i.venueId}`);
    return { data: null, audit: { action: "admin_staff_signed_out", venueId: i.venueId, targetId: i.userId } };
  },

  // The app owner wants manager/owner password recovery to go through a
  // phone call to support rather than a self-service email link (no email
  // is stored per manager, only one per venue; the earlier email-link
  // flow was removed in 0103). The admin sets whatever password the caller
  // dictates; the value itself never goes in the audit row.
  //
  // Security review #4: the caller's identity is only as good as support's
  // own judgment (no typed confirmation here, unlike venue deletion) — an
  // accepted tradeoff at the current scale, where admins personally know
  // every owner. What this *does* add is an owner-facing signal: the manager
  // sees a one-time "your password was reset by support on [date]" notice
  // on next elevation, so a reset the owner didn't expect is at least
  // visible to them, not just buried in an audit row nobody reads day to day.
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  async managerPasswordReset(i: z.infer<typeof venueSchemas.manager>, _ctx: AdminContext) {
    await requireVenueManager(i.venueId, i.managerId);
    await changeManagerPassword(i.managerId, i.newPassword);
    await markAdminPasswordReset(i.managerId);
    revalidatePathSafe(`/admin/venues/${i.venueId}`);
    return { data: null, audit: { action: "admin_manager_password_reset", venueId: i.venueId, targetId: i.managerId } };
  },
};
