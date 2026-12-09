import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { createClient } from "@supabase/supabase-js";

// The venue page's "Најава на локалот" panel (lib/admin/venue-login-core.ts):
// changing the address the venue signs in with, and the set-password link.
const { requireAdmin } = vi.hoisted(() => ({ requireAdmin: vi.fn(async () => ({ adminUserId: "test-admin", requestId: null })) }));
vi.mock("@/lib/admin/guard", () => ({ requireAdmin }));

import {
  getVenueLogin, venueLoginCore, venueLoginSchemas, LOGIN_EMAIL_TAKEN_ERROR, NO_LOGIN_ERROR, SAME_EMAIL_ERROR, SEVERAL_LOGINS_ERROR,
} from "@/lib/admin/venue-login-core";

const url = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const admin = createClient(url, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false } });
const ctx = { adminUserId: "00000000-0000-4000-8000-00000000ad01", requestId: "req-login" };
const tag = `${Date.now()}${Math.random().toString(36).slice(2, 6)}`;
const password = "login-password-123";
const venues: string[] = [];
const users: string[] = [];

async function venue(name: string): Promise<string> {
  const id = (await admin.from("venues").insert({ name: `${name} ${tag}` }).select("id").single()).data!.id as string;
  venues.push(id);
  return id;
}
async function login(venueId: string, email: string): Promise<string> {
  const { data, error } = await admin.auth.admin.createUser({ email, password, email_confirm: true });
  if (error) throw error;
  users.push(data.user.id);
  await admin.from("venue_staff").insert({ user_id: data.user.id, venue_id: venueId });
  return data.user.id;
}

let oneVenue: string;
let oneUser: string;
let severalVenue: string;
let emptyVenue: string;

beforeAll(async () => {
  oneVenue = await venue("Login one");
  oneUser = await login(oneVenue, `login-one-${tag}@old.test`);
  severalVenue = await venue("Login several");
  await login(severalVenue, `login-a-${tag}@test.local`);
  await login(severalVenue, `login-b-${tag}@test.local`);
  emptyVenue = await venue("Login none");
});

afterAll(async () => {
  for (const id of users) await admin.auth.admin.deleteUser(id);
  for (const id of venues) await admin.from("venues").delete().eq("id", id);
});

describe("admin: the venue's login", () => {
  it("reads which login the venue has", async () => {
    expect(await getVenueLogin(oneVenue)).toEqual({ kind: "one", userId: oneUser, email: `login-one-${tag}@old.test` });
    expect(await getVenueLogin(severalVenue)).toEqual({ kind: "several", count: 2 });
    expect(await getVenueLogin(emptyVenue)).toEqual({ kind: "none" });
  });

  it("changes the sign-in address at once, signs the login out everywhere, and audits only the domains", async () => {
    const before = createClient(url, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, { auth: { persistSession: false, autoRefreshToken: false } });
    expect((await before.auth.signInWithPassword({ email: `login-one-${tag}@old.test`, password })).error).toBeNull();
    const newEmail = `login-new-${tag}@new.test`;
    const input = venueLoginSchemas.changeEmail.parse({ venueId: oneVenue, newEmail: `  ${newEmail.toUpperCase()} ` });
    const result = await venueLoginCore.changeEmail(input, ctx);
    expect(result.data).toEqual({ email: newEmail });
    expect(result.audit).toEqual({
      action: "admin_venue_login_email_changed",
      venueId: oneVenue,
      targetId: oneUser,
      details: { old_domain: "old.test", new_domain: "new.test" },
    });
    expect(JSON.stringify(result.audit)).not.toContain("login-");

    const user = (await admin.auth.admin.getUserById(oneUser)).data.user!;
    expect(user.email).toBe(newEmail);
    expect(user.email_confirmed_at).not.toBeNull();
    const anon = createClient(url, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, { auth: { persistSession: false } });
    expect((await anon.auth.signInWithPassword({ email: newEmail, password })).error).toBeNull();
    expect((await anon.auth.signInWithPassword({ email: `login-one-${tag}@old.test`, password })).error).not.toBeNull();
    // Review fix: the session opened before the change is over (its refresh token no longer works).
    expect((await before.auth.refreshSession()).error).not.toBeNull();
  });

  it("refuses an address another account already uses, and the one it already has", async () => {
    const taken = `login-a-${tag}@test.local`;
    await expect(venueLoginCore.changeEmail({ venueId: oneVenue, newEmail: taken }, ctx)).rejects.toThrow(LOGIN_EMAIL_TAKEN_ERROR);
    const current = (await admin.auth.admin.getUserById(oneUser)).data.user!.email!;
    await expect(venueLoginCore.changeEmail({ venueId: oneVenue, newEmail: current }, ctx)).rejects.toThrow(SAME_EMAIL_ERROR);
    expect((await admin.auth.admin.getUserById(oneUser)).data.user!.email).toBe(current);
  });

  it("refuses a venue with several logins or none, for both actions", async () => {
    await expect(venueLoginCore.changeEmail({ venueId: severalVenue, newEmail: `x-${tag}@test.local` }, ctx)).rejects.toThrow(SEVERAL_LOGINS_ERROR);
    await expect(venueLoginCore.sendReset({ venueId: severalVenue }, ctx)).rejects.toThrow(SEVERAL_LOGINS_ERROR);
    await expect(venueLoginCore.changeEmail({ venueId: emptyVenue, newEmail: `x-${tag}@test.local` }, ctx)).rejects.toThrow(NO_LOGIN_ERROR);
    await expect(venueLoginCore.sendReset({ venueId: emptyVenue }, ctx)).rejects.toThrow(NO_LOGIN_ERROR);
  });

  it("sends the set-password link and reports honestly whether it went out", async () => {
    const result = await venueLoginCore.sendReset({ venueId: oneVenue }, ctx);
    expect(typeof result.data.emailSent).toBe("boolean");
    expect(result.audit).toEqual({ action: "admin_venue_login_reset_link", venueId: oneVenue, targetId: oneUser, details: { email_sent: result.data.emailSent } });
  });

  it("validates the new address", () => {
    const venueId = "00000000-0000-4000-8000-000000000001";
    expect(venueLoginSchemas.changeEmail.safeParse({ venueId, newEmail: "не-е-пошта" }).error?.issues[0].message).toBe("Внесете важечка е-пошта.");
    expect(venueLoginSchemas.changeEmail.safeParse({ venueId: "x", newEmail: "a@b.mk" }).success).toBe(false);
  });

  it("the read refuses a caller who is not an admin", async () => {
    requireAdmin.mockRejectedValueOnce(new Error("Admin access required."));
    await expect(getVenueLogin(oneVenue)).rejects.toThrow("Admin access required.");
  });
});
