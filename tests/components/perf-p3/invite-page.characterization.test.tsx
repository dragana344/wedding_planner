/* eslint-disable @typescript-eslint/no-unused-vars -- the mock block is shared by the characterization and steps files */
import { describe, it, expect, beforeEach } from "vitest";
import { vi } from "vitest";
import { isValidElement, type ReactElement } from "react";
import { calls, data, names, resetWorld, settle } from "./world";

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
  const el = (await settle(render(g))) as ReactElement<{ children: ReactElement[] }>;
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

describe("invite page: what it shows and how it fails (pinned on the old code)", () => {
  beforeEach(seed);

  it("unknown slug: not found, and nothing else is read", async () => {
    data.invitation = null;
    await expect(settle(render())).rejects.toThrow("NEXT_NOT_FOUND");
    expect(names()).toEqual(["invitation"]);
  });

  it("shared link: no guest lookups, greeting asked without a token, all slug reads used", async () => {
    const p = await props();
    expect(names().sort()).toEqual(["album", "greeting", "invitation", "rsvpState", "theme"].sort());
    expect(calls.find((c) => c.name === "greeting")!.args).toEqual(["s1", undefined]);
    expect(p).toMatchObject({
      slug: "s1",
      invitee: null,
      guestToken: undefined,
      mySeat: undefined,
      greeting: { enabled: true, sent: false },
      albumPath: "/e/abc",
      photoUrl: "https://files.test/p.jpg",
      rsvp: { phase: "open", deadline: "2027-05-01", postponedTo: null, reconfirm: false },
    });
    expect((p.invitation as Record<string, unknown>).palette_id).toBe(invitationPaletteFor("own-palette", "gold"));
    expect((p.invitation as Record<string, unknown>)._attendance).toBeNull();
  });

  it("personal link: invitee, seat and greeting use the token", async () => {
    const p = await props(TOKEN);
    expect(calls.find((c) => c.name === "invitee")!.args).toEqual(["s1", TOKEN]);
    expect(calls.find((c) => c.name === "seat")!.args).toEqual(["s1", TOKEN]);
    expect(calls.find((c) => c.name === "greeting")!.args).toEqual(["s1", TOKEN]);
    expect(p).toMatchObject({ invitee: { _client: "Гост" }, guestToken: TOKEN, mySeat: { found: true, seat: { table: "T1" } } });
    expect((p.invitation as Record<string, unknown>)._attendance).toBe("all_day");
  });

  it("a token that names nobody shows the shared invitation: no seat read, no token to the greeting", async () => {
    data.invitee = null;
    const p = await props(TOKEN);
    expect(names()).not.toContain("seat");
    expect(calls.find((c) => c.name === "greeting")!.args).toEqual(["s1", undefined]);
    expect(p).toMatchObject({ invitee: null, guestToken: undefined, mySeat: undefined });
  });

  it("a date that moved after the guest answered is passed on, with reconfirm", async () => {
    data.rsvpState = { phase: "open", deadline: "2027-05-01", postponedTo: "2027-07-01", postponedAt: "2027-02-01T00:00:00Z" };
    const p = await props(TOKEN);
    expect(p.rsvp).toMatchObject({ postponedTo: "2027-07-01", reconfirm: true });
    const shared = await props();
    expect(shared.rsvp).toMatchObject({ postponedTo: "2027-07-01", reconfirm: false });
  });

  it("greeting, rsvp state, album and theme each fall back on their own error; the page still renders", async () => {
    data.greeting = new Error("g");
    data.rsvpState = new Error("r");
    data.album = new Error("a");
    data.theme = new Error("t");
    const p = await props();
    expect(p).toMatchObject({ greeting: null, rsvp: null, albumPath: null });
    expect((p.invitation as Record<string, unknown>).palette_id).toBe(invitationPaletteFor("own-palette", undefined));
  });

  it("the invitee read failing fails the page with that error, before seat, greeting, album or theme are read", async () => {
    data.invitee = new Error("invitee down");
    await expect(settle(render(TOKEN))).rejects.toThrow("invitee down");
    expect(names()).toEqual(["invitation", "invitee"]);
  });

  it("the seat read failing fails the page before the album (which can create a token) is read", async () => {
    data.seat = new Error("seat down");
    await expect(settle(render(TOKEN))).rejects.toThrow("seat down");
    expect(names()).not.toContain("album");
    expect(names()).not.toContain("greeting");
  });
});
