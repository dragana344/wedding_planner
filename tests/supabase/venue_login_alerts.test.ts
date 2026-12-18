// T0.3 (0237): a change of the venue's shared sign-in, however it was made, is
// recorded and emailed to the owner; /reset-password changes the password only
// in a session opened from the emailed link.
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

const { sendEmail, ctx } = vi.hoisted(() => ({ sendEmail: vi.fn(), ctx: { client: null as unknown } }));
vi.mock("@/lib/email", () => ({ emailConfigured: () => true, sendEmail }));
vi.mock("@/lib/supabase/server", () => ({ createServerSupabaseClient: async () => ctx.client }));
vi.mock("next/server", async (original) => ({ ...(await original<typeof import("next/server")>()), after: () => {} }));

import { resetPassword } from "@/app/reset-password/actions";
import { sendPendingLoginAlerts } from "@/lib/venue/login-alerts";

const url = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!;
const admin = createClient(url, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false } });
const stamp = Date.now();
const email = `alerts-${stamp}@test.local`;
const contact = `owner-${stamp}@test.local`;
let password = "shared-password-1";
let userId: string;
let venueId: string;

const browser = () => createClient(url, anonKey, { auth: { persistSession: false, autoRefreshToken: false } });
async function signInWithPassword(): Promise<SupabaseClient> {
  const c = browser();
  const { error } = await c.auth.signInWithPassword({ email, password });
  if (error) throw error;
  return c;
}
async function openResetLink(): Promise<SupabaseClient> {
  const { data, error } = await admin.auth.admin.generateLink({ type: "recovery", email });
  if (error) throw error;
  const c = browser();
  const { error: otpError } = await c.auth.verifyOtp({ type: "recovery", token_hash: data.properties.hashed_token });
  if (otpError) throw otpError;
  return c;
}
const pending = async () =>
  (await admin.from("venue_login_alerts").select("kind, previous_email").eq("venue_id", venueId).is("notified_at", null).order("changed_at")).data!;

beforeAll(async () => {
  venueId = (await admin.from("venues").insert({ name: `Аларм ${stamp}`, contact_email: contact }).select("id").single()).data!.id;
  userId = (await admin.auth.admin.createUser({ email, password, email_confirm: true })).data.user!.id;
  const { error } = await admin.from("venue_staff").insert({ venue_id: venueId, user_id: userId });
  if (error) throw error;
});
beforeEach(async () => {
  sendEmail.mockReset().mockResolvedValue(undefined);
  await admin.from("venue_login_alerts").delete().eq("venue_id", venueId);
});
afterAll(async () => {
  await admin.from("venues").delete().eq("id", venueId);
  await admin.auth.admin.deleteUser(userId);
});

describe("/reset-password", () => {
  it("refuses a signed-in employee's password session and leaves the password alone", async () => {
    ctx.client = await signInWithPassword();
    expect(await resetPassword({ password: "changed-by-staff-1" })).toEqual({ ok: false, error: expect.stringContaining("Линкот истекол") });
    expect(await pending()).toEqual([]);
    await signInWithPassword();
  });

  it("saves from the emailed link and signs every other session out", async () => {
    const tablet = await signInWithPassword();
    ctx.client = await openResetLink();
    expect(await resetPassword({ password: "owner-password-22" })).toEqual({ ok: true, admin: false });
    password = "owner-password-22";
    expect((await tablet.auth.refreshSession()).error).not.toBeNull();
    expect((await pending()).map((r) => r.kind)).toEqual(["password"]);
  });

  it("refuses a short password", async () => {
    ctx.client = await openResetLink();
    expect((await resetPassword({ password: "short" })).ok).toBe(false);
  });
});

describe("the owner's alert", () => {
  it("reports a password changed straight against Auth, once", async () => {
    const staff = await signInWithPassword();
    expect((await staff.auth.updateUser({ password: "direct-change-33" })).error).toBeNull();
    password = "direct-change-33";
    const { data: audit } = await admin.from("audit_log").select("action").eq("venue_id", venueId).eq("action", "venue_login_password_changed");
    expect(audit!.length).toBeGreaterThan(0);

    // Two page loads at once: still one email per address.
    await Promise.all([sendPendingLoginAlerts(venueId), sendPendingLoginAlerts(venueId)]);
    expect(sendEmail.mock.calls.map(([m]) => m.to).sort()).toEqual([email, contact].sort());
    expect(sendEmail.mock.calls[0][0].text).toContain(`Аларм ${stamp}`);
    expect(await pending()).toEqual([]);
  });

  it("sends a changed email's alert to the old address, then forgets that address", async () => {
    const next = `alerts-new-${stamp}@test.local`;
    await admin.auth.admin.updateUserById(userId, { email: next, email_confirm: true });
    expect(await pending()).toEqual([{ kind: "email", previous_email: email }]);
    await sendPendingLoginAlerts(venueId);
    const to = sendEmail.mock.calls.map(([m]) => m.to);
    expect(to).toContain(email);
    expect(to).not.toContain(next);
    const { data } = await admin.from("venue_login_alerts").select("previous_email, notified_at").eq("venue_id", venueId).single();
    expect(data).toMatchObject({ previous_email: null, notified_at: expect.any(String) });
    await admin.auth.admin.updateUserById(userId, { email, email_confirm: true });
  });

  it("keeps the alert for the next try when no email went out, but not when only one address failed", async () => {
    await admin.from("venue_login_alerts").insert({ venue_id: venueId, user_id: userId, kind: "password" });
    sendEmail.mockRejectedValue(new Error("Resend responded 500"));
    expect(await sendPendingLoginAlerts(venueId)).toEqual({ sent: 0, failed: 1 });
    expect(await pending()).toHaveLength(1);

    sendEmail.mockReset().mockRejectedValueOnce(new Error("Resend responded 422")).mockResolvedValue(undefined);
    expect(await sendPendingLoginAlerts(venueId)).toEqual({ sent: 1, failed: 0 });
    expect(await pending()).toHaveLength(0);
  });

  it("writes nothing for an account that is no venue's login", async () => {
    const other = (await admin.auth.admin.createUser({ email: `alerts-none-${stamp}@test.local`, password: "some-password-1", email_confirm: true })).data.user!.id;
    await admin.auth.admin.updateUserById(other, { password: "some-password-2" });
    const { data } = await admin.from("venue_login_alerts").select("id").eq("user_id", other);
    expect(data).toEqual([]);
    await admin.auth.admin.deleteUser(other);
  });
});
