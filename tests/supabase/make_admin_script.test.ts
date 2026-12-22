import { execFile } from "node:child_process";
import path from "node:path";
import { promisify } from "node:util";
import { describe, it, expect, afterAll } from "vitest";
import { createClient } from "@supabase/supabase-js";

// scripts/make-admin.mjs against real Auth. Sign-up is public, so the future
// admin's address may already have an account, with a stranger signed in to
// it. The script's other paths need no database:
// tests/lib/admin/make-admin-script.test.ts.
const url = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!;
const admin = createClient(url, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false } });
const users: string[] = [];

afterAll(async () => {
  for (const id of users) await admin.auth.admin.deleteUser(id);
});

const browser = () => createClient(url, anonKey, { auth: { persistSession: false, autoRefreshToken: false } });

describe("make-admin.mjs", () => {
  it("locks out whoever opened the account before: the old password and open sessions stop working", async () => {
    const email = `make-admin-${Date.now()}@team.test`;
    const created = await admin.auth.admin.createUser({ email, password: "password-of-a-stranger", email_confirm: true });
    if (created.error) throw created.error;
    users.push(created.data.user.id);
    const stranger = browser();
    expect((await stranger.auth.signInWithPassword({ email, password: "password-of-a-stranger" })).error).toBeNull();

    const { stdout } = await promisify(execFile)(process.execPath, [path.resolve(__dirname, "../../scripts/make-admin.mjs"), email], {
      env: { ...process.env, NEXT_PUBLIC_SITE_URL: "" },
    });

    expect((await browser().auth.signInWithPassword({ email, password: "password-of-a-stranger" })).error).not.toBeNull();
    expect((await stranger.auth.refreshSession()).error).not.toBeNull();
    const password = stdout.match(/One-time password[^:]*: (\S+)/)![1];
    const { data, error } = await browser().auth.signInWithPassword({ email, password });
    expect(error).toBeNull();
    expect(data.user!.app_metadata).toMatchObject({ role: "platform_admin", must_change_password: true });
  }, 20_000);
});
