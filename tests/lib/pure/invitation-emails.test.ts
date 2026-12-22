// @vitest-environment node
//
// Sending the invitations by email: a run that is cut off (a closed function,
// a lost connection) can be repeated without anyone getting the invitation
// twice, and one event cannot send without end.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { memoryDb, type Row } from "@/tests/helpers/memory-db";
import { fakeResend } from "@/tests/helpers/fake-resend";
import { startVirtualTime, timed } from "@/tests/helpers/virtual-time";

const holder = vi.hoisted(() => ({ client: null as unknown }));
vi.mock("@/lib/supabase/service-role", () => ({ createServiceRoleClient: () => holder.client }));

import { sendInvitationEmails } from "@/lib/couple/invitation-sending";

const SITE = "https://kadesi.example";
/** What one event may send in a day. */
const DAILY_LIMIT = 1000;

const guest = (id: string, fields: Row = {}): Row => ({
  id, event_id: "e1", full_name: `Гостин ${id}`, email: `${id}@example.mk`, invite_token: `token-${id}`,
  invitation_sent_at: null, invitation_channel: null, event_guest_menu_counts: [], ...fields,
});

function world(guests: Row[], hits: Record<string, number> = {}) {
  const event = (id: string): Row => ({ id, couple_names: "Ана и Марко", event_date: "2027-06-12", event_type: "wedding", contact_email: "couple@example.mk", venues: { name: "Сала" } });
  const db = memoryDb(
    {
      events: [event("e1"), event("e2")],
      event_invitations: [{ event_id: "e1", public_slug: "slug1" }, { event_id: "e2", public_slug: "slug2" }],
      event_guests: guests,
    },
    { rate_limit_hit: ({ p_key }) => (hits[p_key as string] = (hits[p_key as string] ?? 0) + 1) },
  );
  holder.client = db.client;
  return { db, hits, sentIds: () => guests.filter((g) => g.invitation_sent_at !== null).map((g) => g.id) };
}

const ids = (guests: Row[]) => guests.map((g) => g.id as string);

beforeEach(() => {
  vi.stubEnv("LOG_SILENT", "1");
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("sendInvitationEmails, cut off half way and pressed again", () => {
  it("reaches every guest, and nobody twice", async () => {
    const guests = ["g1", "g2", "g3", "g4", "g5"].map((id) => guest(id));
    const { sentIds } = world(guests);
    // The third email leaves, but the function is stopped before it hears back.
    const resend = fakeResend({ silentAfterDelivery: (request) => request === 3 });
    void sendInvitationEmails("e1", ids(guests), SITE);
    await vi.waitFor(() => expect(resend.delivered).toHaveLength(3));
    expect(sentIds()).toEqual(["g1", "g2"]);

    const again = await sendInvitationEmails("e1", ids(guests), SITE);

    expect(resend.addresses().sort()).toEqual(["g1@example.mk", "g2@example.mk", "g3@example.mk", "g4@example.mk", "g5@example.mk"]);
    expect(again).toEqual({ sent: 3, already: 2, skipped: 0, failed: 0 });
    expect(sentIds()).toEqual(["g1", "g2", "g3", "g4", "g5"]);
  });

  it("still reaches the rest when the database cannot note one of them, and repeating it delivers nothing twice", async () => {
    const guests = [guest("g1"), guest("g2")];
    const { db, sentIds } = world(guests);
    const resend = fakeResend();
    db.failUpdatesOf.add("event_guests");

    expect(await sendInvitationEmails("e1", ids(guests), SITE)).toEqual({ sent: 2, already: 0, skipped: 0, failed: 0 });
    expect(sentIds()).toEqual([]);

    db.failUpdatesOf.clear();
    await sendInvitationEmails("e1", ids(guests), SITE);
    expect(resend.addresses()).toEqual(["g1@example.mk", "g2@example.mk"]);
    expect(sentIds()).toEqual(["g1", "g2"]);
  });

  it("sends the new text when the celebration changed in between", async () => {
    const guests = [guest("g1")];
    const { db } = world(guests);
    const resend = fakeResend();
    db.failUpdatesOf.add("event_guests");
    await sendInvitationEmails("e1", ["g1"], SITE);
    db.tables.events[0].event_date = "2027-07-03";

    expect((await sendInvitationEmails("e1", ["g1"], SITE)).failed).toBe(0);
    expect(resend.delivered.map((e) => e.text.includes("03.07.2027"))).toEqual([false, true]);
  });
});

describe("sendInvitationEmails to guests who already have it", () => {
  const already = { invitation_sent_at: "2027-01-01T10:00:00.000Z", invitation_channel: "whatsapp" };

  it("leaves them alone, however often it is pressed", async () => {
    const guests = [guest("g1", already), guest("g2")];
    world(guests);
    const resend = fakeResend();
    expect(await sendInvitationEmails("e1", ids(guests), SITE)).toEqual({ sent: 1, already: 1, skipped: 0, failed: 0 });
    expect(await sendInvitationEmails("e1", ids(guests), SITE)).toEqual({ sent: 0, already: 2, skipped: 0, failed: 0 });
    expect(resend.addresses()).toEqual(["g2@example.mk"]);
  });

  it("sends it again when the couple asks for that, each time they ask", async () => {
    const guests = [guest("g1", already)];
    world(guests);
    const resend = fakeResend();
    await sendInvitationEmails("e1", ["g1"], SITE, true);
    await sendInvitationEmails("e1", ["g1"], SITE, true);
    expect(resend.addresses()).toEqual(["g1@example.mk", "g1@example.mk"]);
  });
});

describe("sendInvitationEmails while Resend is busy with others", () => {
  it("waits as Resend asks instead of reporting the guest as failed", async () => {
    startVirtualTime(new Date("2027-02-01T12:00:00Z"));
    world([guest("g1")]);
    const resend = fakeResend({ refuse: (request) => (request === 1 ? { status: 429, name: "rate_limit_exceeded", retryAfter: 2 } : null) });
    const { value, tookMs } = await timed(() => sendInvitationEmails("e1", ["g1"], SITE));
    expect(value).toEqual({ sent: 1, already: 0, skipped: 0, failed: 0 });
    expect(resend.addresses()).toEqual(["g1@example.mk"]);
    expect(tookMs).toBeGreaterThanOrEqual(2000);
  });
});

describe("sendInvitationEmails over the event's daily limit", () => {
  it("stops at the limit: those sent are noted, the rest wait, and another event still sends", async () => {
    const guests = ["g1", "g2", "g3", "g4"].map((id) => guest(id));
    const other = guest("x1", { event_id: "e2" });
    const { hits, sentIds } = world([...guests, other]);
    const resend = fakeResend();
    await sendInvitationEmails("e1", ["g1"], SITE);
    const [eventKey] = Object.keys(hits);
    hits[eventKey] = DAILY_LIMIT - 1;

    const result = await sendInvitationEmails("e1", ids(guests), SITE);

    expect(result).toEqual({ sent: 1, already: 1, skipped: 0, failed: 0, limited: { ok: false, status: 429 } });
    expect(resend.addresses()).toEqual(["g1@example.mk", "g2@example.mk"]);
    expect(sentIds()).toEqual(["g1", "g2"]);

    expect((await sendInvitationEmails("e2", ["x1"], SITE)).sent).toBe(1);
  });

  it("sends nothing when the limit itself cannot be checked", async () => {
    const guests = [guest("g1")];
    const { db } = world(guests);
    db.client.rpc = () => {
      throw new Error("limiter down");
    };
    const resend = fakeResend();
    expect(await sendInvitationEmails("e1", ["g1"], SITE)).toEqual({ sent: 0, already: 0, skipped: 0, failed: 0, limited: { ok: false, status: 503 } });
    expect(resend.delivered).toEqual([]);
  });
});
