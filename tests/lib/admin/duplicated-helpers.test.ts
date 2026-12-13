// @vitest-environment node
//
// Characterization (batch b12): the same input table through every copy of two
// small helpers that were written twice, so merging them cannot change what
// either one accepts, rejects or says.
//   1. the admin-typed e-mail schema (admin-users-core, venue-login-core)
//   2. "is this YYYY-MM-DD a real calendar day" (event-actions-core's extendAccess,
//      venue-events' event date)
import { describe, it, expect, vi } from "vitest";

vi.mock("@/lib/admin/guard", () => ({ requireAdmin: vi.fn() }));
vi.mock("@/lib/admin/reset-redirect", () => ({ passwordResetRedirectTo: vi.fn() }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/supabase/service-role", () => ({ createServiceRoleClient: () => ({}) }));

import { adminUserSchemas } from "@/lib/admin/admin-users-core";
import { venueLoginSchemas } from "@/lib/admin/venue-login-core";
import { eventSchemas } from "@/lib/admin/event-actions-core";
import { spaceCheckBody } from "@/lib/api/schemas";

const UUID = "11111111-1111-4111-8111-111111111111";

const EMAILS: unknown[] = [
  "a@b.co",
  "  A@B.CO  ",
  "Филип@пример.мк",
  "ФИЛИП@Example.com",
  "",
  "   ",
  "no-at-sign",
  "a@b",
  "a b@c.de",
  `${"a".repeat(330)}@b.co`,
  `${"a".repeat(64)}@${"b".repeat(60)}.com`,
  "a@b.co\n",
  "a@b.co ,x@y.co",
  null,
  undefined,
  42,
  {},
];

const viaAdmin = (v: unknown) => adminUserSchemas.add.safeParse({ email: v, confirmEmail: typeof v === "string" ? v : "x" });
const viaVenue = (v: unknown) => venueLoginSchemas.changeEmail.safeParse({ venueId: UUID, newEmail: v });

type Parsed = { success: true; data: unknown } | { success: false; error: { issues: { path: PropertyKey[]; message: string }[] } };
function summary(r: Parsed, key: string) {
  if (r.success) return { ok: true as const, value: (r.data as Record<string, unknown>)[key] };
  return { ok: false as const, issues: r.error.issues.filter((i) => i.path[0] === key).map((i) => i.message) };
}

describe("admin e-mail schema: both copies agree on every input", () => {
  it.each(EMAILS.map((v) => [JSON.stringify(v) ?? "undefined", v]))("%s", (_label, v) => {
    const a = summary(viaAdmin(v), "email");
    const b = summary(viaVenue(v), "newEmail");
    expect(a).toEqual(b);
  });

  it("pins the observable behaviour", () => {
    expect(summary(viaVenue("  A@B.CO "), "newEmail")).toEqual({ ok: true, value: "a@b.co" });
    expect(summary(viaVenue(""), "newEmail")).toEqual({ ok: false, issues: ["Внесете важечка е-пошта."] });
    expect(summary(viaVenue(null), "newEmail")).toEqual({ ok: false, issues: ["Внесете важечка е-пошта."] });
    expect(summary(viaVenue(`${"a".repeat(330)}@b.co`), "newEmail")).toEqual({ ok: false, issues: ["Е-поштата е предолга."] });
  });
});

const DATES: unknown[] = [
  "2027-02-28",
  "2028-02-29",
  "2027-02-29",
  "2027-02-31",
  "2026-04-31",
  "2026-13-01",
  "2026-00-10",
  "2026-01-00",
  "2026-12-31",
  "0000-01-01",
  "0001-01-01",
  "9999-12-31",
  "2027-2-3",
  "2027-02-03 ",
  " 2027-02-03",
  "2027-02-03T00:00:00Z",
  "+002027-01-01",
  "２０２７-02-03",
  "",
  "abc",
  "2027/02/03",
];

const viaExtend = (v: unknown) => eventSchemas.extendAccess.safeParse({ eventId: UUID, until: v });
const viaEventDate = (v: unknown) =>
  spaceCheckBody.safeParse({ kind: "full", room_ids: [], date: v, start_time: null, end_time: null });

describe("calendar-day check: both copies agree on every string", () => {
  it.each(DATES.map((v) => [JSON.stringify(v), v]))("%s", (_label, v) => {
    expect(viaExtend(v).success).toBe(viaEventDate(v).success);
  });

  it("pins accept/reject and the messages each caller shows", () => {
    expect(viaExtend("2028-02-29").success).toBe(true);
    expect(viaExtend("2027-02-29").success).toBe(false);
    const ext = viaExtend("2027-02-31");
    expect(!ext.success && ext.error.issues[0].message).toBe("Неважечки датум: таков ден не постои во календарот.");
    const bad = viaExtend("2027-2-3");
    expect(!bad.success && bad.error.issues[0].message).toBe("Неважечки датум.");
    const ev = viaEventDate("2027-02-31");
    expect(!ev.success && ev.error.issues[0].message).toBe("Внесете важечки датум (ГГГГ-ММ-ДД).");
    expect(viaExtend(null).success).toBe(true); // until is nullable
    expect(viaEventDate(null).success).toBe(false); // event date is required
  });
});
