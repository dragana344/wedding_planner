/* eslint-disable @typescript-eslint/no-unused-vars -- the mock block is shared by the characterization and steps files */
import { describe, it, expect, beforeEach } from "vitest";
import { vi } from "vitest";
import { isValidElement, type ReactElement } from "react";
import { calls, data, names, resetWorld, run } from "./world";

vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("NEXT_NOT_FOUND");
  },
}));
vi.mock("@/components/invite/FullInvitation", () => ({ FullInvitation: () => null }));
vi.mock("@/lib/couple/invitations", async () => {
  const w = await import("./world");
  return {
    getInvitationBySlug: (slug: string) => w.read("invitation", slug),
    getInvitationPhotoUrl: (p: string | null) => (p ? `https://files.test/${p}` : null),
  };
});
vi.mock("@/lib/couple/invitation-program", () => ({
  invitationForGuest: (inv: Record<string, unknown>, attendance: unknown) => ({ ...inv, _attendance: attendance }),
  inviteeForClient: (i: { fullName: string }) => ({ _client: i.fullName }),
}));
vi.mock("@/lib/couple/rsvp", async () => {
  const w = await import("./world");
  return { getInviteeByToken: (slug: string, token: string) => w.read("invitee", slug, token) };
});
vi.mock("@/lib/couple/guest-page", async () => {
  const w = await import("./world");
  return { getSeatByToken: (slug: string, token: string) => w.read("seat", slug, token) };
});
vi.mock("@/lib/couple/invite-greetings", async () => {
  const w = await import("./world");
  return { getInvitationGreetingState: (slug: string, token?: string) => w.read("greeting", slug, token) };
});
vi.mock("@/lib/couple/invite-album", async () => {
  const w = await import("./world");
  return { getInvitationAlbumPath: (slug: string) => w.read("album", slug) };
});
vi.mock("@/lib/couple/rsvp-window", async () => {
  const w = await import("./world");
  return { getInvitationRsvpState: (slug: string) => w.read("rsvpState", slug) };
});
vi.mock("@/lib/couple/event-theme-server", async () => {
  const w = await import("./world");
  return { getEventThemeIdBySlug: (slug: string) => w.read("theme", slug) };
});

import Page from "@/app/invite/[slug]/page";
import { FullInvitation } from "@/components/invite/FullInvitation";
import { invitationPaletteFor } from "@/lib/couple/event-theme";

const TOKEN = "tok_AAAAAAAAAAAAAAAAAAAAAA";
const INVITATION = { couple_names: "Ана и Борис", event_date: "2027-06-12", start_time: "18:00:00", venue_name: "Сала", palette_id: "own-palette", photo_path: "p.jpg" };

function render(g?: string) {
  return Page({ params: Promise.resolve({ slug: "s1" }), searchParams: Promise.resolve({ g }) });
}
async function props(g?: string): Promise<Record<string, unknown>> {
  const el = (await render(g)) as ReactElement<{ children: ReactElement[] }>;
  const full = el.props.children[0] as ReactElement<Record<string, unknown>>;
  expect(isValidElement(full) && full.type === FullInvitation).toBe(true);
  return full.props;
}
function seed() {
  resetWorld();
  Object.assign(data, {
    invitation: INVITATION,
    invitee: { fullName: "Гост", rsvpStatus: "confirmed", answeredAt: "2027-01-01T00:00:00Z", attendance: "all_day" },
    seat: { found: true, seat: { table: "T1" } },
    greeting: { enabled: true, sent: false },
    rsvpState: { phase: "open", deadline: "2027-05-01", postponedTo: null, postponedAt: null },
    album: "/e/abc",
    theme: { eventId: "e1", themeId: "gold", eventType: "wedding" },
  });
}

// Sequential steps = rounds of virtual time in which every read that is
// waiting finishes together (each fake read costs exactly one step).
describe("invite page: sequential steps", () => {
  beforeEach(seed);

  it("shared link", async () => {
    const r = await run(render());
    expect(r.ok).toBe(true);
    expect({ reads: calls.length, steps: r.steps }).toEqual({ reads: 5, steps: 2 });
  });

  it("personal link", async () => {
    const r = await run(render(TOKEN));
    expect(r.ok).toBe(true);
    expect({ reads: calls.length, steps: r.steps }).toEqual({ reads: 7, steps: 4 });
  });
});
