import { describe, it, expect, beforeEach, vi } from "vitest";
import { count, resetWorld } from "./world";

// How many times one invitation page request asks "which event is this slug?"
// (select event_id from event_invitations where public_slug = ...), counted
// through a fake service-role client. getInvitationBySlug (wider columns) is
// not part of this count. react's cache() is swapped for a per-request memo.

vi.mock("server-only", () => ({}));
vi.mock("react", async (orig) => {
  const w = await import("./world");
  return { ...(await orig<typeof import("react")>()), cache: w.memoCache };
});
vi.mock("@/lib/supabase/service-role", async () => {
  const w = await import("./world");
  function chain(table: string): unknown {
    const data = table === "event_invitations" ? { event_id: "ev1" } : null;
    const proxy: unknown = new Proxy(
      {},
      {
        get: (_t, prop) => {
          if (prop === "then") return (resolve: (v: unknown) => void) => resolve({ data, error: null });
          return () => proxy;
        },
      },
    );
    return proxy;
  }
  return {
    createServiceRoleClient: () => ({
      from: (table: string) => {
        w.calls.push({ name: `from:${table}`, args: [] });
        return chain(table);
      },
      rpc: () => Promise.resolve({ data: true, error: null }),
    }),
  };
});

import { getInviteeByToken } from "@/lib/couple/rsvp";
import { getSeatByToken } from "@/lib/couple/guest-page";
import { getInvitationGreetingState } from "@/lib/couple/invite-greetings";
import { getInvitationRsvpState } from "@/lib/couple/rsvp-window";
import { getInvitationAlbumPath } from "@/lib/couple/invite-album";
import { getEventThemeIdBySlug } from "@/lib/couple/event-theme-server";

const TOKEN = "tok_AAAAAAAAAAAAAAAAAAAAAA";
const quiet = (p: Promise<unknown>) => p.catch(() => undefined);

describe("invitation page: slug lookups per request (personal link)", () => {
  beforeEach(resetWorld);

  it("event_invitations lookups made by the six slug-based reads", async () => {
    const slug = "s1";
    await quiet(getInviteeByToken(slug, TOKEN));
    await quiet(getSeatByToken(slug, TOKEN));
    await quiet(getInvitationGreetingState(slug, TOKEN));
    await Promise.all([quiet(getInvitationRsvpState(slug)), quiet(getInvitationAlbumPath(slug)), quiet(getEventThemeIdBySlug(slug))]);
    expect(count("from:event_invitations")).toBe(7);
  });
});
