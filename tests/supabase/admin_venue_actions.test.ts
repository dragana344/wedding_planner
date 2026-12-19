import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { createClient } from "@supabase/supabase-js";

// The read query of kept payments calls requireAdmin(), which needs a Next
// request: mocked as in admin_queries.test.ts.
const { requireAdmin } = vi.hoisted(() => ({ requireAdmin: vi.fn(async () => ({ adminUserId: "test-admin", requestId: null })) }));
vi.mock("@/lib/admin/guard", () => ({ requireAdmin }));

import { venueActionCore, venueSchemas } from "@/lib/admin/venue-actions-core";
import { listOrphanedPayments } from "@/lib/admin/queries";

const admin = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false } });
const ctx = { adminUserId: "00000000-0000-4000-8000-00000000ad01", requestId: "req-admin" };
let venueId: string;
let planId: string;

beforeAll(async () => {
  venueId = (await admin.from("venues").insert({ name: "Action Venue" }).select("id").single()).data!.id;
  planId = (await admin.from("plans").insert({ name: `Action plan ${Date.now()}` }).select("id").single()).data!.id;
});
afterAll(async () => {
  await admin.from("venues").delete().eq("id", venueId);
  await admin.from("plans").delete().eq("id", planId);
});

describe("admin venue actions", () => {
  it("renames, changes plan and audits each change", async () => {
    const r1 = await venueActionCore.rename({ venueId, name: "Нова Сала" }, ctx);
    expect(r1.audit).toMatchObject({ action: "admin_venue_renamed", venueId });
    await venueActionCore.setPlan({ venueId, planId }, ctx);
    const { data } = await admin.from("venues").select("name, plan_id").eq("id", venueId).single();
    expect(data).toEqual({ name: "Нова Сала", plan_id: planId });
  });

  it("saves and clears an override", async () => {
    await venueActionCore.saveOverride({ venueId, featureKey: "reservations", enabled: true, limitOverride: false, limitValue: null, note: "договор" }, ctx);
    expect((await admin.from("venue_feature_overrides").select("enabled, note, updated_by").eq("venue_id", venueId).single()).data).toEqual({ enabled: true, note: "договор", updated_by: ctx.adminUserId });
    await venueActionCore.saveOverride({ venueId, featureKey: "reservations", enabled: null, limitOverride: false, limitValue: null, note: null }, ctx);
    expect((await admin.from("venue_feature_overrides").select("*").eq("venue_id", venueId)).data).toEqual([]);
  });

  // Group E decision 4 (0205): the levels replace block/unblock; blocked_at
  // and blocked_reason stay a mirror of the "blocked" level.
  it("sets each restriction level with the reason, audits it, and mirrors a block to blocked_at", async () => {
    const warning = await venueActionCore.setRestriction(venueSchemas.setRestriction.parse({ venueId, level: "warning" }), ctx);
    expect(warning.audit).toEqual({ action: "admin_venue_restriction_changed", venueId, details: { from: "none", to: "warning", reason_length: 0 } });
    expect((await admin.from("venues").select("restriction, restriction_reason, blocked_at").eq("id", venueId).single()).data).toEqual({
      restriction: "warning",
      restriction_reason: null,
      blocked_at: null,
    });

    const blocked = await venueActionCore.setRestriction({ venueId, level: "blocked", reason: "неплатено" }, ctx);
    expect(blocked.audit.details).toEqual({ from: "warning", to: "blocked", reason_length: 9 });
    const row = (await admin.from("venues").select("restriction, restriction_reason, restricted_at, blocked_at, blocked_reason").eq("id", venueId).single()).data!;
    expect(row).toMatchObject({ restriction: "blocked", restriction_reason: "неплатено", blocked_reason: "неплатено" });
    expect(row.blocked_at).toBe(row.restricted_at);

    await venueActionCore.setRestriction({ venueId, level: "none", reason: "заборавено" }, ctx);
    expect((await admin.from("venues").select("restriction, restriction_reason, restricted_at, blocked_at").eq("id", venueId).single()).data).toEqual({
      restriction: "none",
      restriction_reason: null,
      restricted_at: null,
      blocked_at: null,
    });
  });

  it("needs a reason for read-only and blocked, not for a warning", () => {
    for (const level of ["read_only", "blocked"]) {
      const parsed = venueSchemas.setRestriction.safeParse({ venueId, level, reason: "  " });
      expect(parsed.success).toBe(false);
      expect(parsed.error!.issues[0].message).toBe("Внесете причина.");
    }
    expect(venueSchemas.setRestriction.safeParse({ venueId, level: "warning" }).success).toBe(true);
    expect(venueSchemas.setRestriction.safeParse({ venueId, level: "frozen", reason: "x" }).success).toBe(false);
  });

  // Decision 1 (0205): manual billing.
  it("records payments, moves paid-until to the latest period end, edits and deletes them, auditing each", async () => {
    await venueActionCore.setBilling({ venueId, billingPeriod: "yearly", paidUntil: null }, ctx);
    const first = await venueActionCore.addPayment(
      venueSchemas.addPayment.parse({ venueId, receivedOn: "2026-12-01", amount: 1500.5, periodFrom: "2026-12-01", periodTo: "2026-12-31", note: "уплата на сметка" }),
      ctx,
    );
    expect(first.audit).toMatchObject({
      action: "admin_venue_payment_added",
      venueId,
      details: { amount: 1500.5, received_on: "2026-12-01", period_from: "2026-12-01", period_to: "2026-12-31", note_length: 16 },
    });
    expect((await admin.from("venues").select("billing_period, paid_until").eq("id", venueId).single()).data).toEqual({ billing_period: "yearly", paid_until: "2026-12-31" });
    const stored = (await admin.from("venue_payments").select("amount, note, created_by").eq("id", first.data.id).single()).data!;
    expect({ ...stored, amount: Number(stored.amount) }).toEqual({ amount: 1500.5, note: "уплата на сметка", created_by: ctx.adminUserId });

    // An older period never moves paid-until back.
    const older = await venueActionCore.addPayment({ venueId, receivedOn: "2026-11-01", amount: 1000, periodFrom: "2026-11-01", periodTo: "2026-11-30", note: "" }, ctx);
    expect((await admin.from("venues").select("paid_until").eq("id", venueId).single()).data!.paid_until).toBe("2026-12-31");

    // Editing a period to end later moves it forward.
    const edited = await venueActionCore.updatePayment({ venueId, paymentId: older.data.id, receivedOn: "2026-11-01", amount: 1200, periodFrom: "2027-01-01", periodTo: "2027-01-31", note: "" }, ctx);
    expect(edited.audit).toMatchObject({ action: "admin_venue_payment_updated", targetId: older.data.id, details: { amount: 1200 } });
    expect((await admin.from("venues").select("paid_until").eq("id", venueId).single()).data!.paid_until).toBe("2027-01-31");

    // 0208: deleting the payment paid-until stood on falls back to the latest one left.
    const deleted = await venueActionCore.deletePayment({ venueId, paymentId: older.data.id }, ctx);
    expect(deleted.audit).toMatchObject({ action: "admin_venue_payment_deleted", details: { amount: 1200, period_to: "2027-01-31" } });
    expect((await admin.from("venues").select("paid_until").eq("id", venueId).single()).data!.paid_until).toBe("2026-12-31");
    await expect(venueActionCore.deletePayment({ venueId, paymentId: older.data.id }, ctx)).rejects.toThrow("Плаќањето не постои.");

    // A payment of another venue cannot be edited or deleted through this one.
    const otherVenueId = (await admin.from("venues").insert({ name: "Other Billing Venue" }).select("id").single()).data!.id;
    try {
      await expect(venueActionCore.deletePayment({ venueId: otherVenueId, paymentId: first.data.id }, ctx)).rejects.toThrow("Плаќањето не постои.");
      await expect(
        venueActionCore.updatePayment({ venueId: otherVenueId, paymentId: first.data.id, receivedOn: "2026-12-01", amount: 1, periodFrom: "2026-12-01", periodTo: "2026-12-02", note: "" }, ctx),
      ).rejects.toThrow("Плаќањето не постои.");
    } finally {
      await admin.from("venues").delete().eq("id", otherVenueId);
    }

    const billing = await venueActionCore.setBilling({ venueId, billingPeriod: "monthly", paidUntil: "2026-12-15" }, ctx);
    expect(billing.audit).toEqual({
      action: "admin_venue_billing_updated",
      venueId,
      details: { period_from: "yearly", period_to: "monthly", paid_until_from: "2026-12-31", paid_until_to: "2026-12-15" },
    });

    // Review fix: without paidUntil only the period changes (the form sends it only when edited).
    const periodOnly = await venueActionCore.setBilling(venueSchemas.setBilling.parse({ venueId, billingPeriod: "yearly" }), ctx);
    expect((await admin.from("venues").select("billing_period, paid_until").eq("id", venueId).single()).data).toEqual({ billing_period: "yearly", paid_until: "2026-12-15" });
    expect(periodOnly.audit.details).toEqual({ period_from: "monthly", period_to: "yearly", paid_until_from: "2026-12-15", paid_until_to: "2026-12-15" });
  });

  // 0208: paid-until follows edits and deletions of the payment it stands on.
  it("moves paid-until back when the payment it stands on is edited earlier or deleted", async () => {
    const vid = (await admin.from("venues").insert({ name: "Paid Until Venue" }).select("id").single()).data!.id;
    const paidUntil = async () => (await admin.from("venues").select("paid_until").eq("id", vid).single()).data!.paid_until;
    const pay = (periodFrom: string, periodTo: string) =>
      venueActionCore.addPayment({ venueId: vid, receivedOn: periodFrom, amount: 100, periodFrom, periodTo, note: "" }, ctx);
    try {
      const year = await pay("2027-01-01", "2027-12-31");
      expect(await paidUntil()).toBe("2027-12-31");
      // A yearly payment typed wrong, corrected to a month: paid-until follows it down.
      await venueActionCore.updatePayment({ venueId: vid, paymentId: year.data.id, receivedOn: "2027-01-01", amount: 100, periodFrom: "2027-01-01", periodTo: "2027-01-31", note: "" }, ctx);
      expect(await paidUntil()).toBe("2027-01-31");

      const feb = await pay("2027-02-01", "2027-02-28");
      const mar = await pay("2027-03-01", "2027-03-31");
      expect(await paidUntil()).toBe("2027-03-31");
      // Deleting an older payment changes nothing; deleting the latest falls back to the next one.
      await venueActionCore.deletePayment({ venueId: vid, paymentId: feb.data.id }, ctx);
      expect(await paidUntil()).toBe("2027-03-31");
      await venueActionCore.deletePayment({ venueId: vid, paymentId: mar.data.id }, ctx);
      expect(await paidUntil()).toBe("2027-01-31");
      // An edit that keeps the period end, or a date the admin set by hand, stays.
      await venueActionCore.setBilling({ venueId: vid, billingPeriod: "monthly", paidUntil: "2027-06-30" }, ctx);
      await venueActionCore.updatePayment({ venueId: vid, paymentId: year.data.id, receivedOn: "2027-01-01", amount: 150, periodFrom: "2027-01-01", periodTo: "2027-01-15", note: "" }, ctx);
      expect(await paidUntil()).toBe("2027-06-30");
      // T1.5 (0239): also a date set by hand to EARLIER than the payment's end. A new note does not push it forward again.
      await venueActionCore.setBilling({ venueId: vid, billingPeriod: "monthly", paidUntil: "2027-01-10" }, ctx);
      await venueActionCore.updatePayment({ venueId: vid, paymentId: year.data.id, receivedOn: "2027-01-01", amount: 150.5, periodFrom: "2027-01-01", periodTo: "2027-01-15", note: "исправка" }, ctx);
      expect(await paidUntil()).toBe("2027-01-10");
      // The last payment gone, with paid-until standing on it: none left, so no date.
      await venueActionCore.setBilling({ venueId: vid, billingPeriod: "monthly", paidUntil: "2027-01-15" }, ctx);
      await venueActionCore.deletePayment({ venueId: vid, paymentId: year.data.id }, ctx);
      expect(await paidUntil()).toBeNull();
    } finally {
      await admin.from("venue_payments").delete().eq("venue_id", vid);
      await admin.from("venues").delete().eq("id", vid);
    }
  });

  it("validates a payment: amount above zero, period in order, note up to 200 characters", () => {
    const base = { venueId, receivedOn: "2026-12-01", amount: 100, periodFrom: "2026-12-01", periodTo: "2026-12-31", note: "" };
    expect(venueSchemas.addPayment.safeParse(base).success).toBe(true);
    expect(venueSchemas.addPayment.safeParse({ ...base, amount: 0 }).error!.issues[0].message).toBe("Износот мора да е поголем од 0.");
    expect(venueSchemas.addPayment.safeParse({ ...base, periodTo: "2026-11-30" }).error!.issues[0].message).toBe("Крајот на периодот не може да е пред почетокот.");
    expect(venueSchemas.addPayment.safeParse({ ...base, note: "x".repeat(201) }).success).toBe(false);
    expect(venueSchemas.addPayment.safeParse({ ...base, receivedOn: "2026-02-30" }).success).toBe(false);
  });

  // 0208: payments are accounting records — they outlive the venue, with its name.
  it("keeps the payments, with the venue's last name, when the venue is deleted", async () => {
    const goneVenueId = (await admin.from("venues").insert({ name: "Billing Gone Venue" }).select("id").single()).data!.id;
    const { data: payment } = await admin
      .from("venue_payments")
      .insert({ venue_id: goneVenueId, received_on: "2026-12-01", amount: 10, period_from: "2026-12-01", period_to: "2026-12-31" })
      .select("id, venue_name")
      .single();
    expect(payment!.venue_name).toBe("Billing Gone Venue");
    await admin.from("venues").update({ name: "Billing Gone Venue (renamed)" }).eq("id", goneVenueId);
    try {
      const { error } = await admin.rpc("delete_venue_account", { p_venue_id: goneVenueId, p_actor_id: null, p_request_id: null });
      expect(error).toBeNull();
      expect((await admin.from("venues").select("id").eq("id", goneVenueId)).data).toEqual([]);
      const kept = (await admin.from("venue_payments").select("venue_id, venue_name, amount").eq("id", payment!.id).single()).data!;
      expect({ ...kept, amount: Number(kept.amount) }).toEqual({ venue_id: null, venue_name: "Billing Gone Venue (renamed)", amount: 10 });
      // The admin still sees it.
      const orphaned = await listOrphanedPayments();
      expect(orphaned.find((p) => p.id === payment!.id)).toMatchObject({ venueName: "Billing Gone Venue (renamed)", amount: 10, periodTo: "2026-12-31" });
    } finally {
      await admin.from("venue_payments").delete().eq("id", payment!.id);
    }
  });

  it("refuses deletion unless the typed name matches", async () => {
    await expect(venueActionCore.remove({ venueId, confirmName: "погрешно" }, ctx)).rejects.toThrow("Внесете го точното име на локалот.");
  });

  it("refuses a staff action on a user who is not staff of the venue", async () => {
    // Any well-formed uuid works: the membership check must reject before
    // ever calling the Auth admin API, so this id need not belong to a real
    // user for the refusal to prove the guard runs.
    const strangerId = "11111111-2222-4000-8000-333333333333";
    await expect(venueActionCore.staffSignOut({ venueId, userId: strangerId }, ctx)).rejects.toThrow("не е вработен");
  });

  it("resets a manager's password to whatever the admin types (admin-mediated, no self-service email) and refuses a manager from another venue", async () => {
    const managerId = (await admin.rpc("create_venue_manager", { p_venue_id: venueId, p_name: "Тест Менаџер за ресет", p_password: "old-password-123", p_is_owner: false })).data as string;
    const result = await venueActionCore.managerPasswordReset({ venueId, managerId, newPassword: "dictated-over-phone-1" }, ctx);
    expect(result.audit).toMatchObject({ action: "admin_manager_password_reset", venueId, targetId: managerId });
    const verify = await admin.rpc("verify_venue_manager", { p_venue_id: venueId, p_name: "Тест Менаџер за ресет", p_password: "dictated-over-phone-1" });
    expect(verify.data![0].error_code).toBeNull();

    // Security review #4: no identity check on the phone caller, but the
    // manager must see a one-time notice next time they elevate.
    const { data: afterReset } = await admin.from("venue_managers").select("password_reset_notice_at").eq("id", managerId).single();
    expect(afterReset!.password_reset_notice_at).not.toBeNull();

    const otherVenueId = (await admin.from("venues").insert({ name: "Other Action Venue" }).select("id").single()).data!.id;
    await expect(venueActionCore.managerPasswordReset({ venueId: otherVenueId, managerId, newPassword: "dictated-over-phone-2" }, ctx)).rejects.toThrow("не припаѓа");
    await admin.from("venues").delete().eq("id", otherVenueId);
  });

  it("refuses to touch a venue that doesn't exist", async () => {
    const missingId = "22222222-3333-4000-8000-444444444444";
    await expect(venueActionCore.rename({ venueId: missingId, name: "Нема" }, ctx)).rejects.toThrow("Локалот не постои.");
    await expect(venueActionCore.setPlan({ venueId: missingId, planId }, ctx)).rejects.toThrow("Локалот не постои.");
    await expect(venueActionCore.setRestriction({ venueId: missingId, level: "blocked", reason: "тест" }, ctx)).rejects.toThrow("Локалот не постои.");
    await expect(venueActionCore.setBilling({ venueId: missingId, billingPeriod: "monthly", paidUntil: null }, ctx)).rejects.toThrow("Локалот не постои.");
    await expect(
      venueActionCore.addPayment({ venueId: missingId, receivedOn: "2026-12-01", amount: 10, periodFrom: "2026-12-01", periodTo: "2026-12-31", note: "" }, ctx),
    ).rejects.toThrow("Локалот не постои.");
  });

  it("ignores a limit override on a switch feature (server-side clamp, not just the client's)", async () => {
    // "seating" is kind: "switch" (lib/entitlements/features.ts) — a
    // malicious or buggy caller sending limitOverride/limitValue for it must
    // never have those values stored or audited as if they were real.
    const r = await venueActionCore.saveOverride({ venueId, featureKey: "seating", enabled: true, limitOverride: true, limitValue: 999, note: null }, ctx);
    expect(r.audit).toMatchObject({ details: { limit_override: false, limit: null } });
    const { data } = await admin.from("venue_feature_overrides").select("limit_override, limit_value").eq("venue_id", venueId).eq("feature_key", "seating").single();
    expect(data).toEqual({ limit_override: false, limit_value: null });
    await admin.from("venue_feature_overrides").delete().eq("venue_id", venueId).eq("feature_key", "seating");
  });
});
