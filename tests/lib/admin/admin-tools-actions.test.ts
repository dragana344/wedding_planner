// @vitest-environment node
//
// Every new admin Server Action (admins page, venue login panel) refuses a
// caller who is not a signed-in admin before running or auditing anything
// (adminAction, lib/admin/actions.ts).
import { describe, it, expect, vi } from "vitest";

const mocks = vi.hoisted(() => {
  class AdminAccessError extends Error {
    constructor() {
      super("Admin access required.");
    }
  }
  return { AdminAccessError, recordAudit: vi.fn(), serviceRole: vi.fn() };
});
vi.mock("@/lib/admin/guard", () => ({
  AdminAccessError: mocks.AdminAccessError,
  requireAdmin: vi.fn(async () => {
    throw new mocks.AdminAccessError();
  }),
}));
vi.mock("@/lib/audit", () => ({ recordAudit: mocks.recordAudit }));
vi.mock("@/lib/supabase/service-role", () => ({ createServiceRoleClient: mocks.serviceRole }));

import { addAdminUser, removeAdminUser } from "@/app/admin/(panel)/admins/actions";
import { changeVenueLoginEmail, sendVenueLoginResetLink } from "@/app/admin/(panel)/venues/[id]/login-actions";

const VENUE = "7c9e6679-7425-40de-944b-e07fc1f90ae7";

describe("admin tool actions", () => {
  it("refuse a non-admin without touching Auth, the database or the audit log", async () => {
    const refused = { ok: false, error: "Потребна е админ најава." };
    expect(await addAdminUser({ email: "a@team.test", confirmEmail: "a@team.test" })).toEqual(refused);
    expect(await removeAdminUser({ userId: VENUE })).toEqual(refused);
    expect(await changeVenueLoginEmail({ venueId: VENUE, newEmail: "a@b.mk" })).toEqual(refused);
    expect(await sendVenueLoginResetLink({ venueId: VENUE })).toEqual(refused);
    expect(mocks.serviceRole).not.toHaveBeenCalled();
    expect(mocks.recordAudit).not.toHaveBeenCalled();
  });
});
