// @vitest-environment node
//
// The rules of removing an admin (lib/admin/admin-users-core.ts) that a
// shared test database cannot set up — exactly one admin left, and two
// admins removing each other at the same moment — against a stubbed Auth.
// The real-Auth flows are in tests/supabase/admin_users.test.ts.
import { describe, it, expect, vi, beforeEach } from "vitest";

type User = { id: string; email: string; created_at: string; app_metadata: Record<string, unknown> };
const state = vi.hoisted(() => ({ users: [] as User[], rpc: vi.fn(async () => ({ error: null })), afterUpdate: null as null | (() => void) }));

vi.mock("@/lib/admin/guard", () => ({ requireAdmin: vi.fn(async () => ({ adminUserId: "a1", requestId: null })) }));
vi.mock("@/lib/admin/reset-redirect", () => ({ passwordResetRedirectTo: vi.fn(async () => undefined) }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/supabase/service-role", () => ({
  createServiceRoleClient: () => ({
    rpc: state.rpc,
    auth: {
      admin: {
        listUsers: async () => ({ data: { users: state.users.map((u) => ({ ...u, app_metadata: { ...u.app_metadata } })) }, error: null }),
        getUserById: async (id: string) => ({ data: { user: state.users.find((u) => u.id === id) ?? null }, error: null }),
        updateUserById: async (id: string, patch: { app_metadata?: Record<string, unknown> }) => {
          const user = state.users.find((u) => u.id === id)!;
          if (patch.app_metadata) user.app_metadata = patch.app_metadata;
          state.afterUpdate?.();
          return { data: { user }, error: null };
        },
      },
    },
  }),
}));

import { adminUsersCore, LAST_ADMIN_ERROR, REMOVE_SELF_ERROR } from "@/lib/admin/admin-users-core";

const adminUser = (id: string): User => ({ id, email: `${id}@team.test`, created_at: "2026-01-01T00:00:00Z", app_metadata: { role: "platform_admin" } });
const ctx = { adminUserId: "a1", requestId: null };

beforeEach(() => {
  state.users = [];
  state.afterUpdate = null;
  state.rpc.mockClear();
});

describe("removing an admin", () => {
  it("never removes the last admin", async () => {
    state.users = [adminUser("a2")];
    // The caller (a1) is not in the list here: only one admin is left either way.
    await expect(adminUsersCore.remove({ userId: "a2" }, ctx)).rejects.toThrow(LAST_ADMIN_ERROR);
    expect(state.users[0].app_metadata.role).toBe("platform_admin");
    expect(state.rpc).not.toHaveBeenCalled();
  });

  it("never removes yourself, even with other admins left", async () => {
    state.users = [adminUser("a1"), adminUser("a2"), adminUser("a3")];
    await expect(adminUsersCore.remove({ userId: "a1" }, ctx)).rejects.toThrow(REMOVE_SELF_ERROR);
    expect(state.users.every((u) => u.app_metadata.role === "platform_admin")).toBe(true);
  });

  it("removes another admin and ends their sessions", async () => {
    state.users = [adminUser("a1"), adminUser("a2")];
    const result = await adminUsersCore.remove({ userId: "a2" }, ctx);
    expect(state.users[1].app_metadata.role).toBeNull();
    expect(state.rpc).toHaveBeenCalledWith("admin_sign_out_user", { p_user_id: "a2" });
    expect(result.audit).toEqual({ action: "admin_user_removed", targetId: "a2", details: { email_domain: "team.test" } });
  });

  it("puts the role back when a simultaneous removal left nobody", async () => {
    state.users = [adminUser("a1"), adminUser("a2")];
    // The other admin's request removes a1 right as this one removes a2.
    state.afterUpdate = () => {
      state.users[0].app_metadata = { role: null };
      state.afterUpdate = null;
    };
    await expect(adminUsersCore.remove({ userId: "a2" }, ctx)).rejects.toThrow(LAST_ADMIN_ERROR);
    expect(state.users[1].app_metadata.role).toBe("platform_admin");
    expect(state.rpc).not.toHaveBeenCalled();
  });
});
