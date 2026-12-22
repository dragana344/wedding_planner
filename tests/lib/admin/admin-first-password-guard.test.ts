// @vitest-environment node
//
// Group E review: an admin added from the panel carries
// app_metadata.must_change_password; requireAdmin sends their pages to
// /admin/first-password and refuses every other action and read until it is
// cleared - only the first-password page and action get through.
import { describe, it, expect, vi, beforeEach } from "vitest";

const auth = vi.hoisted(() => ({ user: null as null | { id: string; app_metadata: Record<string, unknown>; factors?: { status: string }[] } }));
vi.mock("@/lib/supabase/server", () => ({
  createServerSupabaseClient: async () => ({
    auth: {
      getUser: async () => ({ data: { user: auth.user }, error: null }),
      // A session that never passed a second step.
      getClaims: async () => ({ data: { claims: { aal: "aal1" } }, error: null }),
    },
  }),
}));
vi.mock("next/headers", () => ({ headers: async () => new Headers({ "x-request-id": "req-1" }) }));
const redirect = vi.hoisted(() =>
  vi.fn((path: string) => {
    throw new Error(`REDIRECT ${path}`);
  }),
);
vi.mock("next/navigation", () => ({ redirect }));
const audit = vi.hoisted(() => vi.fn());
vi.mock("@/lib/audit", () => ({ recordAudit: audit }));

import { AdminAccessError, requireAdmin } from "@/lib/admin/guard";
import { adminAction } from "@/lib/admin/actions";
import { z } from "zod";

const ADMIN_ID = "00000000-0000-4000-8000-00000000ad09";
beforeEach(() => {
  redirect.mockClear();
  audit.mockClear();
});

describe("an admin who still has to set their own password", () => {
  beforeEach(() => {
    auth.user = { id: ADMIN_ID, app_metadata: { role: "platform_admin", must_change_password: true } };
  });

  it("is sent from every admin page to /admin/first-password, and refused anything else", async () => {
    await expect(requireAdmin({ page: true })).rejects.toThrow("REDIRECT /admin/first-password");
    await expect(requireAdmin()).rejects.toBeInstanceOf(AdminAccessError);
  });

  it("reaches only the first-password step", async () => {
    await expect(requireAdmin({ page: true, allowFirstPassword: true })).resolves.toMatchObject({ adminUserId: ADMIN_ID, mustChangePassword: true, requestId: "req-1" });
    const run = vi.fn(async () => ({ data: "done" }));
    expect(await adminAction(z.object({}), run)({})).toEqual({ ok: false, error: "Потребна е админ најава." });
    expect(run).not.toHaveBeenCalled();
    expect(await adminAction(z.object({}), run, { allowFirstPassword: true })({})).toEqual({ ok: true, data: "done" });
  });
});

describe("an admin with their own password", () => {
  it("passes as before", async () => {
    auth.user = { id: ADMIN_ID, app_metadata: { role: "platform_admin", must_change_password: false } };
    await expect(requireAdmin({ page: true })).resolves.toMatchObject({ adminUserId: ADMIN_ID, mustChangePassword: false });
    expect(redirect).not.toHaveBeenCalled();
  });

  it("someone without the role still goes to the login", async () => {
    auth.user = { id: ADMIN_ID, app_metadata: { must_change_password: true } };
    await expect(requireAdmin({ page: true, allowFirstPassword: true })).rejects.toThrow("REDIRECT /admin/login");
  });
});

// The code from an authenticator app is gone (DECISIONS.md, 2026-12-22).
describe("an admin signed in with the password alone", () => {
  it("opens every page, read and action, also with an authenticator app linked earlier", async () => {
    auth.user = { id: ADMIN_ID, app_metadata: { role: "platform_admin" }, factors: [{ status: "verified" }] };
    await expect(requireAdmin({ page: true })).resolves.toMatchObject({ adminUserId: ADMIN_ID, requestId: "req-1" });
    await expect(requireAdmin()).resolves.toMatchObject({ adminUserId: ADMIN_ID });
    expect(await adminAction(z.object({}), async () => ({ data: "done" }))({})).toEqual({ ok: true, data: "done" });
    expect(redirect).not.toHaveBeenCalled();
  });
});
