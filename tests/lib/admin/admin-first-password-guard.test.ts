// @vitest-environment node
//
// Group E review: an admin added from the panel carries
// app_metadata.must_change_password; requireAdmin sends their pages to
// /admin/first-password and refuses every other action and read until it is
// cleared - only the first-password page and action get through.
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const auth = vi.hoisted(() => ({ user: null as null | { id: string; app_metadata: Record<string, unknown>; factors?: { status: string }[] }, aal: "aal2" }));
vi.mock("@/lib/supabase/server", () => ({
  createServerSupabaseClient: async () => ({
    auth: {
      getUser: async () => ({ data: { user: auth.user }, error: null }),
      getClaims: async () => ({ data: { claims: { aal: auth.aal } }, error: null }),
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
  auth.aal = "aal2";
});

describe("an admin who still has to set their own password", () => {
  beforeEach(() => {
    auth.user = { id: ADMIN_ID, app_metadata: { role: "platform_admin", must_change_password: true } };
    // Their own password comes before the authenticator app.
    auth.aal = "aal1";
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

// T0.4: the password alone never opens the panel.
describe("the second step of an admin's sign-in", () => {
  beforeEach(() => {
    auth.user = { id: ADMIN_ID, app_metadata: { role: "platform_admin" }, factors: [{ status: "verified" }] };
    auth.aal = "aal1";
  });
  afterEach(() => vi.unstubAllEnvs());

  it("sends every page to /admin/two-factor and refuses every action until the code is entered", async () => {
    await expect(requireAdmin({ page: true })).rejects.toThrow("REDIRECT /admin/two-factor");
    await expect(requireAdmin()).rejects.toBeInstanceOf(AdminAccessError);
    // The first-password exception is only for an admin who still has that step.
    await expect(requireAdmin({ allowFirstPassword: true })).rejects.toBeInstanceOf(AdminAccessError);
    const run = vi.fn(async () => ({ data: "done" }));
    expect(await adminAction(z.object({}), run)({})).toEqual({ ok: false, error: "Потребна е админ најава." });
    expect(run).not.toHaveBeenCalled();
    await expect(requireAdmin({ page: true, allowWithoutTwoFactor: true })).resolves.toMatchObject({ twoFactorPassed: false, twoFactorEnrolled: true });

    auth.aal = "aal2";
    await expect(requireAdmin({ page: true })).resolves.toMatchObject({ twoFactorPassed: true });
  });

  it("is skipped only with ADMIN_MFA_REQUIRED=0", async () => {
    vi.stubEnv("ADMIN_MFA_REQUIRED", "");
    await expect(requireAdmin({ page: true })).rejects.toThrow("REDIRECT /admin/two-factor");
    vi.stubEnv("ADMIN_MFA_REQUIRED", "0");
    await expect(requireAdmin({ page: true })).resolves.toMatchObject({ adminUserId: ADMIN_ID });
  });
});
