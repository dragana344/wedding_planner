import { describe, it, expect, afterAll, vi } from "vitest";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

// /admin/admins (lib/admin/admin-users-core.ts) against real Auth: adding an
// admin (new account or an account without a role), the refusals, and
// removing one. The last-admin rule needs a database with exactly one admin,
// which a shared test database never is — it is covered with a stubbed
// client in tests/lib/admin/admin-users-core.test.ts.
const { requireAdmin } = vi.hoisted(() => ({ requireAdmin: vi.fn(async () => ({ adminUserId: "test-admin", requestId: null })) }));
vi.mock("@/lib/admin/guard", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/admin/guard")>()), requireAdmin }));
// The first-password step runs with the admin's own session: the signed-in test client stands in for the cookie one.
const session = vi.hoisted(() => ({ client: null as unknown }));
vi.mock("@/lib/supabase/server", () => ({ createServerSupabaseClient: async () => session.client }));

import {
  adminUsersCore, adminUserSchemas, listAdminUsers, ALREADY_ADMIN_ERROR, CONFIRM_MISMATCH_ERROR, NOT_ADMIN_ERROR, REMOVE_SELF_ERROR, VENUE_LOGIN_ERROR,
} from "@/lib/admin/admin-users-core";
import { checkAdmin } from "@/lib/admin/guard";
import { adminFirstPasswordCore, adminFirstPasswordSchema, ALREADY_SET_ERROR } from "@/lib/admin/first-password-core";
import { MIN_PASSWORD_LENGTH } from "@/lib/security/password";

const url = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!;
const admin = createClient(url, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false } });
const tag = `${Date.now()}${Math.random().toString(36).slice(2, 6)}`;
const ctx = { adminUserId: "00000000-0000-4000-8000-00000000ad01", requestId: "req-admins" };
const users: string[] = [];
const venues: string[] = [];

afterAll(async () => {
  for (const id of users) await admin.auth.admin.deleteUser(id);
  for (const id of venues) await admin.from("venues").delete().eq("id", id);
});

async function signIn(email: string, password: string): Promise<SupabaseClient> {
  const c = createClient(url, anonKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const { error } = await c.auth.signInWithPassword({ email, password });
  if (error) throw error;
  return c;
}

async function add(email: string) {
  const result = await adminUsersCore.add(adminUserSchemas.add.parse({ email, confirmEmail: email }), ctx);
  users.push(result.data.userId);
  return result;
}

describe("admin: add an admin", () => {
  it("creates the account with the admin role and a one-time password that signs in", async () => {
    const email = `new-admin-${tag}@team.test`;
    const result = await add(email.toUpperCase());
    expect(result.data.email).toBe(email);
    expect(result.data.password.length).toBeGreaterThanOrEqual(MIN_PASSWORD_LENGTH);
    expect(result.audit).toEqual({
      action: "admin_user_added",
      targetId: result.data.userId,
      details: { email_domain: "team.test", email_sent: result.data.emailSent, existing_account: false },
    });
    expect(JSON.stringify(result.audit)).not.toContain("new-admin");

    const client = await signIn(email, result.data.password);
    // The one-time password was seen by the adding admin: the new admin must pick their own first.
    expect(await checkAdmin(client)).toMatchObject({ adminUserId: result.data.userId, mustChangePassword: true });
    expect((await listAdminUsers()).map((a) => a.email)).toContain(email);
  });

  it("makes the new admin set their own password once, keeping the role and ending other sessions", async () => {
    const email = `first-pass-${tag}@team.test`;
    const result = await add(email);
    const client = await signIn(email, result.data.password);
    const other = await signIn(email, result.data.password);
    const adminCtx = (await checkAdmin(client))!;
    expect(adminCtx.mustChangePassword).toBe(true);

    session.client = client;
    const done = await adminFirstPasswordCore.set(adminFirstPasswordSchema.parse({ password: "own-admin-password-1" }), adminCtx);
    expect(done.audit).toEqual({ action: "admin_first_password_set", targetId: result.data.userId });
    const user = (await admin.auth.admin.getUserById(result.data.userId)).data.user!;
    expect(user.app_metadata).toMatchObject({ role: "platform_admin", must_change_password: false });
    expect(await checkAdmin(await signIn(email, "own-admin-password-1"))).toMatchObject({ adminUserId: result.data.userId, mustChangePassword: false });
    await expect(signIn(email, result.data.password)).rejects.toThrow();
    // The other device's session is over (its refresh token no longer works).
    expect((await other.auth.refreshSession()).error).not.toBeNull();
    // Only once.
    await expect(adminFirstPasswordCore.set({ password: "another-password-1" }, { ...adminCtx, mustChangePassword: false })).rejects.toThrow(ALREADY_SET_ERROR);
    expect(adminFirstPasswordSchema.safeParse({ password: "short" }).success).toBe(false);
  });

  it("gives the role to an account that has none, with a fresh password", async () => {
    const email = `former-admin-${tag}@team.test`;
    const existing = (await admin.auth.admin.createUser({ email, password: "old-password-123", email_confirm: true })).data.user!;
    users.push(existing.id);
    const result = await adminUsersCore.add({ email, confirmEmail: email }, ctx);
    expect(result.data.userId).toBe(existing.id);
    expect(result.audit.details.existing_account).toBe(true);
    expect(await checkAdmin(await signIn(email, result.data.password))).toMatchObject({ adminUserId: existing.id });
  });

  it("refuses an admin twice, a venue login, and a confirmation that differs", async () => {
    const email = `twice-${tag}@team.test`;
    await add(email);
    await expect(adminUsersCore.add({ email, confirmEmail: email }, ctx)).rejects.toThrow(ALREADY_ADMIN_ERROR);

    const staffEmail = `staff-${tag}@venue.test`;
    const staff = (await admin.auth.admin.createUser({ email: staffEmail, password: "staff-password-1", email_confirm: true })).data.user!;
    users.push(staff.id);
    const venueId = (await admin.from("venues").insert({ name: `Admins venue ${tag}` }).select("id").single()).data!.id as string;
    venues.push(venueId);
    await admin.from("venue_staff").insert({ user_id: staff.id, venue_id: venueId });
    await expect(adminUsersCore.add({ email: staffEmail, confirmEmail: staffEmail }, ctx)).rejects.toThrow(VENUE_LOGIN_ERROR);
    expect((await admin.auth.admin.getUserById(staff.id)).data.user!.app_metadata.role).toBeUndefined();

    const mismatch = adminUserSchemas.add.safeParse({ email: "a@team.test", confirmEmail: "b@team.test" });
    expect(mismatch.error?.issues[0].message).toBe(CONFIRM_MISMATCH_ERROR);
    expect(adminUserSchemas.add.safeParse({ email: "A@team.test", confirmEmail: " a@team.test " }).success).toBe(true);
  });
});

describe("admin: remove an admin", () => {
  it("clears the role and ends the sessions, so the guard refuses at once", async () => {
    const email = `remove-me-${tag}@team.test`;
    const { data } = await add(email);
    const client = await signIn(email, data.password);
    expect(await checkAdmin(client)).not.toBeNull();

    const result = await adminUsersCore.remove({ userId: data.userId }, ctx);
    expect(result.audit).toEqual({ action: "admin_user_removed", targetId: data.userId, details: { email_domain: "team.test" } });
    expect(await checkAdmin(client)).toBeNull();
    expect((await admin.auth.admin.getUserById(data.userId)).data.user!.app_metadata.role ?? null).toBeNull();
    expect((await listAdminUsers()).map((a) => a.id)).not.toContain(data.userId);
  });

  it("refuses removing yourself and someone who is not an admin", async () => {
    const { data } = await add(`self-${tag}@team.test`);
    await expect(adminUsersCore.remove({ userId: data.userId }, { ...ctx, adminUserId: data.userId })).rejects.toThrow(REMOVE_SELF_ERROR);
    const plain = (await admin.auth.admin.createUser({ email: `plain-${tag}@team.test`, password: "plain-password-1", email_confirm: true })).data.user!;
    users.push(plain.id);
    await expect(adminUsersCore.remove({ userId: plain.id }, ctx)).rejects.toThrow(NOT_ADMIN_ERROR);
  });

  it("the list refuses a caller who is not an admin", async () => {
    requireAdmin.mockRejectedValueOnce(new Error("Admin access required."));
    await expect(listAdminUsers()).rejects.toThrow("Admin access required.");
  });
});
