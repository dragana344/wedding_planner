// Sign-in is email and password only (DECISIONS.md, 2026-12-22), but an account
// may still carry an authenticator app from the time the admin panel asked for
// its code. Auth refuses a new password from a session without that code, and
// no screen asks for one any more, so the app must not stand in the way.
import { createHmac } from "node:crypto";
import { afterAll, describe, expect, it, vi } from "vitest";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

// Both steps run with the person's own session: the test client stands in for the cookie one.
const session = vi.hoisted(() => ({ client: null as unknown }));
vi.mock("@/lib/supabase/server", () => ({ createServerSupabaseClient: async () => session.client }));

import { resetPassword } from "@/app/reset-password/actions";
import { adminUsersCore } from "@/lib/admin/admin-users-core";
import { adminFirstPasswordCore } from "@/lib/admin/first-password-core";
import { checkAdmin } from "@/lib/admin/guard";

const url = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!;
const admin = createClient(url, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false } });
const tag = `${Date.now()}${Math.random().toString(36).slice(2, 6)}`;
const OLD_PASSWORD = "old-password-123";
const users: string[] = [];

afterAll(async () => {
  for (const id of users) await admin.auth.admin.deleteUser(id);
});

const browser = () => createClient(url, anonKey, { auth: { persistSession: false, autoRefreshToken: false } });

async function signIn(email: string, password: string): Promise<SupabaseClient> {
  const c = browser();
  const { error } = await c.auth.signInWithPassword({ email, password });
  if (error) throw error;
  return c;
}

async function openResetLink(email: string): Promise<SupabaseClient> {
  const { data, error } = await admin.auth.admin.generateLink({ type: "recovery", email });
  if (error) throw error;
  const c = browser();
  const { error: otpError } = await c.auth.verifyOtp({ type: "recovery", token_hash: data.properties.hashed_token });
  if (otpError) throw otpError;
  return c;
}

/** The current 6-digit code, as an authenticator app computes it (RFC 6238: SHA-1, 30 s). */
function totp(secret: string): string {
  const bits = [...secret.replace(/=+$/, "").toUpperCase()].map((c) => "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567".indexOf(c).toString(2).padStart(5, "0")).join("");
  const key = Buffer.from((bits.match(/.{8}/g) ?? []).map((b) => parseInt(b, 2)));
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30_000)));
  const hash = createHmac("sha1", key).update(counter).digest();
  return String((hash.readUInt32BE(hash[19] & 15) & 0x7fffffff) % 1_000_000).padStart(6, "0");
}

/** An account that linked an authenticator app and entered its first code. */
async function accountWithApp(name: string, appMetadata: Record<string, unknown>): Promise<{ id: string; email: string }> {
  const email = `${name}-${tag}@team.test`;
  const { data, error } = await admin.auth.admin.createUser({ email, password: OLD_PASSWORD, email_confirm: true, app_metadata: appMetadata });
  if (error) throw error;
  users.push(data.user.id);
  const { mfa } = (await signIn(email, OLD_PASSWORD)).auth;
  const { data: factor, error: enrollError } = await mfa.enroll({ factorType: "totp" });
  if (enrollError) throw enrollError;
  const { error: verifyError } = await mfa.challengeAndVerify({ factorId: factor.id, code: totp(factor.totp.secret) });
  if (verifyError) throw verifyError;
  expect(await appsOf(data.user.id)).toBe(1);
  return { id: data.user.id, email };
}

const appsOf = async (userId: string) => (await admin.auth.admin.mfa.listFactors({ userId })).data!.factors.length;

// Each test hashes several passwords, which is slow next to the other files.
describe("an account with an authenticator app from before", { timeout: 20_000 }, () => {
  it("sets a new password from the emailed link alone, and the app is gone", async () => {
    const { id, email } = await accountWithApp("reset-app", { role: "platform_admin" });
    session.client = await openResetLink(email);
    expect(await resetPassword({ password: "brand-new-password-1" })).toEqual({ ok: true, admin: true });
    expect(await appsOf(id)).toBe(0);
    expect(await checkAdmin(await signIn(email, "brand-new-password-1"))).toMatchObject({ adminUserId: id });
  });

  it("sets its own first password when it is made an admin again", async () => {
    const { id, email } = await accountWithApp("again-app", {});
    const { data } = await adminUsersCore.add({ email, confirmEmail: email }, { adminUserId: "00000000-0000-4000-8000-00000000ad01", requestId: null });
    const client = await signIn(email, data.password);
    session.client = client;
    await adminFirstPasswordCore.set({ password: "own-admin-password-1" }, (await checkAdmin(client))!);
    expect(await appsOf(id)).toBe(0);
    expect(await checkAdmin(await signIn(email, "own-admin-password-1"))).toMatchObject({ adminUserId: id, mustChangePassword: false });
  });

  it("keeps the app and the password when the session is not from the emailed link", async () => {
    const { id, email } = await accountWithApp("no-link-app", { role: "platform_admin" });
    session.client = await signIn(email, OLD_PASSWORD);
    expect((await resetPassword({ password: "brand-new-password-1" })).ok).toBe(false);
    expect(await appsOf(id)).toBe(1);
    await signIn(email, OLD_PASSWORD);
  });
});
