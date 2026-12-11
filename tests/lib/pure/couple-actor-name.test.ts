// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from "vitest";

const maybeSingle = vi.fn();
const eqCalls: Array<[string, string]> = [];
const chain: Record<string, unknown> = {};
chain.select = vi.fn(() => chain);
chain.eq = vi.fn((col: string, val: string) => {
  eqCalls.push([col, val]);
  return chain;
});
chain.maybeSingle = maybeSingle;
const from = vi.fn(() => chain);

vi.mock("@/lib/supabase/service-role", () => ({ createServiceRoleClient: () => ({ from }) }));

import { coupleActorName } from "@/lib/changes/server";

const ORG = "11111111-1111-4111-8111-111111111111";
const EVENT = "22222222-2222-4222-8222-222222222222";

function req(headers: Record<string, string> = {}) {
  return new Request("http://localhost/api/couple/x", { headers });
}

beforeEach(() => {
  maybeSingle.mockReset();
  from.mockClear();
  eqCalls.length = 0;
});

describe("coupleActorName", () => {
  it("is the couple for the shared login, without touching the database", async () => {
    expect(await coupleActorName(req(), EVENT)).toBe("Младенците");
    expect(from).not.toHaveBeenCalled();
  });

  it("is the real name of a full organizer, looked up inside this event", async () => {
    maybeSingle.mockResolvedValue({ data: { full_name: "Марија Петрова" } });
    expect(await coupleActorName(req({ "x-couple-organizer-id": ORG }), EVENT)).toBe("Марија Петрова");
    expect(eqCalls).toContainEqual(["id", ORG]);
    expect(eqCalls).toContainEqual(["event_id", EVENT]);
  });

  it("falls back to the couple when the id has no row (other event) or the organizer has no name", async () => {
    maybeSingle.mockResolvedValue({ data: null });
    expect(await coupleActorName(req({ "x-couple-organizer-id": ORG }), EVENT)).toBe("Младенците");
    maybeSingle.mockResolvedValue({ data: { full_name: null } });
    expect(await coupleActorName(req({ "x-couple-organizer-id": ORG }), EVENT)).toBe("Младенците");
  });

  it("ignores a malformed organizer id", async () => {
    expect(await coupleActorName(req({ "x-couple-organizer-id": "not-a-uuid" }), EVENT)).toBe("Младенците");
    expect(from).not.toHaveBeenCalled();
  });
});
