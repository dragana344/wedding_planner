// @vitest-environment node
import { describe, it, expect, afterEach, vi } from "vitest";
import { createClient } from "@supabase/supabase-js";
import { upsertInvitation } from "@/lib/couple/invitations";
import { getInviteeByToken, submitRsvpBySlug } from "@/lib/couple/rsvp";
import { resolveAnswer } from "@/lib/couple/rsvp-answers";

const admin = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!
);

async function makeEventWithInvitation(coupleNames: string) {
  const { data: venue } = await admin.from("venues").insert({ name: `RSVP Venue ${coupleNames}` }).select().single();
  const { data: event } = await admin
    .from("events")
    .insert({ venue_id: venue!.id, couple_names: coupleNames, event_date: "2027-07-01" })
    .select()
    .single();
  const invitation = await upsertInvitation(event!.id, { template_id: "romantic-floral", message: null });
  return { venueId: venue!.id, eventId: event!.id, slug: invitation.public_slug };
}

describe("lib/couple/rsvp: submitRsvpBySlug", () => {
  it("updates an existing guest's status and party size, keeping their side untouched", async () => {
    const { venueId, eventId, slug } = await makeEventWithInvitation("Match Couple");
    const { data: guest } = await admin
      .from("event_guests")
      .insert({ event_id: eventId, full_name: "Mila Milova", rsvp_status: "pending", party_size: 1, side: "bride" })
      .select()
      .single();

    await submitRsvpBySlug(slug, { fullName: "mila milova", status: "confirmed", partySize: 3 });

    const { data: updated } = await admin.from("event_guests").select("*").eq("id", guest!.id).single();
    expect(updated!.rsvp_status).toBe("confirmed");
    expect(updated!.party_size).toBe(3);
    expect(updated!.side).toBe("bride");

    await admin.from("venues").delete().eq("id", venueId);
  });

  it("adds nobody when no name matches: the answer waits for the couple", async () => {
    const { venueId, eventId, slug } = await makeEventWithInvitation("Unmatched Couple");

    const result = await submitRsvpBySlug(slug, { fullName: "Petar Petrovski", status: "confirmed", partySize: 2 });
    expect(result).toEqual({ eventId, guestId: null, answerId: expect.any(String), remember: expect.any(String) });

    const { data: guests } = await admin.from("event_guests").select("id").eq("event_id", eventId);
    expect(guests).toEqual([]);
    const { data: answers } = await admin
      .from("event_rsvp_answers")
      .select("full_name, guest_id, status, party_size, match, review_state, review_reason")
      .eq("event_id", eventId);
    expect(answers).toEqual([
      { full_name: "Petar Petrovski", guest_id: null, status: "confirmed", party_size: 2, match: "review", review_state: "pending", review_reason: null },
    ]);

    await admin.from("venues").delete().eq("id", venueId);
  });

  it("0179: a name that matches more than one guest changes nobody and waits for the couple", async () => {
    const { venueId, eventId, slug } = await makeEventWithInvitation("Duplicate Name Couple");
    await admin.from("event_guests").insert([
      { event_id: eventId, full_name: "Ana Petrovska", rsvp_status: "pending", party_size: 1 },
      { event_id: eventId, full_name: "Ana Petrovska", rsvp_status: "pending", party_size: 1 },
    ]);

    const result = await submitRsvpBySlug(slug, { fullName: "Ana Petrovska", status: "confirmed", partySize: 1 });
    expect(result).toEqual({ eventId, guestId: null, answerId: expect.any(String), remember: expect.any(String) });

    const { data: guests } = await admin.from("event_guests").select("*").eq("event_id", eventId);
    // No new guest, and neither ambiguous row was overwritten.
    expect(guests).toHaveLength(2);
    expect(guests!.every((g) => g.rsvp_status === "pending")).toBe(true);
    const { data: answers } = await admin.from("event_rsvp_answers").select("guest_id, match, review_state").eq("event_id", eventId);
    expect(answers).toEqual([{ guest_id: null, match: "review", review_state: "pending" }]);

    await admin.from("venues").delete().eq("id", venueId);
  });

  it("does not overwrite an existing guest's party size when declining", async () => {
    const { venueId, eventId, slug } = await makeEventWithInvitation("Decline Couple");
    const { data: guest } = await admin
      .from("event_guests")
      .insert({ event_id: eventId, full_name: "Jovan Jovanovski", rsvp_status: "invited", party_size: 2 })
      .select()
      .single();

    await submitRsvpBySlug(slug, { fullName: "Jovan Jovanovski", status: "declined", partySize: 1 });

    const { data: updated } = await admin.from("event_guests").select("*").eq("id", guest!.id).single();
    expect(updated!.rsvp_status).toBe("declined");
    expect(updated!.party_size).toBe(2);

    await admin.from("venues").delete().eq("id", venueId);
  });

  it("sets a new declined guest's party size to 1, respecting the party_size > 0 constraint", async () => {
    const { venueId, eventId, slug } = await makeEventWithInvitation("New Decline Couple");

    const { answerId } = await submitRsvpBySlug(slug, { fullName: "Someone Else", status: "declined", partySize: 5 });
    await resolveAnswer(eventId, answerId!, { kind: "new" }, "couple");

    const { data: guests } = await admin.from("event_guests").select("*").eq("event_id", eventId);
    expect(guests![0].rsvp_status).toBe("declined");
    expect(guests![0].party_size).toBe(1);

    await admin.from("venues").delete().eq("id", venueId);
  });

  it("rejects a blank name and an unknown slug", async () => {
    const { venueId, slug } = await makeEventWithInvitation("Validation Couple");

    await expect(submitRsvpBySlug(slug, { fullName: "   ", status: "confirmed", partySize: 1 })).rejects.toThrow();
    await expect(submitRsvpBySlug("no-such-slug", { fullName: "Someone", status: "confirmed", partySize: 1 })).rejects.toThrow();

    await admin.from("venues").delete().eq("id", venueId);
  });
});

async function addGuest(eventId: string, fields: Record<string, unknown> = {}) {
  const { data } = await admin
    .from("event_guests")
    .insert({ event_id: eventId, full_name: "Петар Петровски", rsvp_status: "invited", party_size: 1, ...fields })
    .select("id, invite_token")
    .single();
  return data!;
}

describe("lib/couple/rsvp: personal invite links (A1)", () => {
  it("finds the guest a token belongs to, only within that invitation's event", async () => {
    const mine = await makeEventWithInvitation("Token Couple");
    const other = await makeEventWithInvitation("Other Token Couple");
    const guest = await addGuest(mine.eventId, { party_size: 3, side: "shared", group_name: "Тајна група" });
    const stranger = await addGuest(other.eventId);

    const invitee = await getInviteeByToken(mine.slug, guest.invite_token);
    expect(invitee).toMatchObject({ fullName: "Петар Петровски", rsvpStatus: "invited", partySize: 3 });
    // Only what the guest's own page needs: no id, token, side, group (0229) or notes.
    expect(JSON.stringify(invitee)).not.toContain("Тајна група");
    expect(Object.keys(invitee!).sort()).toEqual(
      ["allergies", "answeredAt", "attendance", "childrenCount", "fullName", "householdNames", "menuCounts", "noMealCount", "partySize", "rsvpComment", "rsvpStatus"].sort(),
    );

    expect(await getInviteeByToken(mine.slug, stranger.invite_token)).toBeNull();
    expect(await getInviteeByToken(mine.slug, "A".repeat(24))).toBeNull();
    expect(await getInviteeByToken(mine.slug, "not a token")).toBeNull();
    expect(await getInviteeByToken("no-such-slug", guest.invite_token)).toBeNull();

    await admin.from("venues").delete().in("id", [mine.venueId, other.venueId]);
  });

  it("answers for the token's guest without a name", async () => {
    const { venueId, eventId, slug } = await makeEventWithInvitation("Token Answer Couple");
    const guest = await addGuest(eventId);

    await submitRsvpBySlug(slug, { guestToken: guest.invite_token, status: "confirmed", partySize: 2 });

    const { data: rows } = await admin.from("event_guests").select("*").eq("event_id", eventId);
    expect(rows).toHaveLength(1);
    expect(rows![0]).toMatchObject({ id: guest.id, rsvp_status: "confirmed", party_size: 2, rsvp_previous_status: "invited" });
    expect(rows![0].rsvp_changed_via_link_at).not.toBeNull();

    await admin.from("venues").delete().eq("id", venueId);
  });

  it("uses the token's guest even when a submitted name points at someone else", async () => {
    const { venueId, eventId, slug } = await makeEventWithInvitation("Token Wins Couple");
    const guest = await addGuest(eventId);
    const namesake = await addGuest(eventId, { full_name: "Ана Анова" });

    await submitRsvpBySlug(slug, { guestToken: guest.invite_token, fullName: "Ана Анова", status: "declined", partySize: 1 });

    const { data: g } = await admin.from("event_guests").select("rsvp_status").eq("id", guest.id).single();
    const { data: n } = await admin.from("event_guests").select("rsvp_status").eq("id", namesake.id).single();
    expect(g!.rsvp_status).toBe("declined");
    expect(n!.rsvp_status).toBe("invited");

    await admin.from("venues").delete().eq("id", venueId);
  });

  it("rejects a token from another event or an unknown token, changing nothing", async () => {
    const mine = await makeEventWithInvitation("Reject Token Couple");
    const other = await makeEventWithInvitation("Reject Other Couple");
    const stranger = await addGuest(other.eventId);

    await expect(
      submitRsvpBySlug(mine.slug, { guestToken: stranger.invite_token, status: "confirmed", partySize: 1 }),
    ).rejects.toThrow("Поканата не е пронајдена.");
    await expect(submitRsvpBySlug(mine.slug, { guestToken: "B".repeat(24), status: "confirmed", partySize: 1 })).rejects.toThrow(
      "Поканата не е пронајдена.",
    );

    const { data: s } = await admin.from("event_guests").select("rsvp_status").eq("id", stranger.id).single();
    expect(s!.rsvp_status).toBe("invited");
    const { count } = await admin.from("event_guests").select("id", { count: "exact", head: true }).eq("event_id", mine.eventId);
    expect(count).toBe(0);

    await admin.from("venues").delete().in("id", [mine.venueId, other.venueId]);
  });
});

describe("lib/couple/rsvp: full answers (A2-A5)", () => {
  it("stores 'later' without touching the party size, and records what it replaced", async () => {
    const { venueId, eventId, slug } = await makeEventWithInvitation("Later Couple");
    const guest = await addGuest(eventId, { party_size: 4, rsvp_status: "confirmed" });

    await submitRsvpBySlug(slug, { guestToken: guest.invite_token, status: "later", partySize: 1 });

    const { data } = await admin.from("event_guests").select("*").eq("id", guest.id).single();
    expect(data).toMatchObject({ rsvp_status: "later", party_size: 4, rsvp_previous_status: "confirmed" });

    await admin.from("venues").delete().eq("id", venueId);
  });

  it("stores children, allergies and comment with a yes", async () => {
    const { venueId, eventId, slug } = await makeEventWithInvitation("Full Answer Couple");
    const guest = await addGuest(eventId);

    await submitRsvpBySlug(slug, {
      guestToken: guest.invite_token,
      status: "confirmed",
      partySize: 3,
      childrenCount: 1,
      allergies: "  ореви  ",
      comment: "  Доаѓаме со радост!  ",
    });

    const { data } = await admin.from("event_guests").select("*").eq("id", guest.id).single();
    expect(data).toMatchObject({
      rsvp_status: "confirmed",
      party_size: 3,
      children_count: 1,
      allergies: "ореви",
      rsvp_comment: "Доаѓаме со радост!",
    });
    expect(await getInviteeByToken(slug, guest.invite_token)).toMatchObject({
      rsvpStatus: "confirmed",
      childrenCount: 1,
      menuCounts: {},
      allergies: "ореви",
      rsvpComment: "Доаѓаме со радост!",
    });

    await admin.from("venues").delete().eq("id", venueId);
  });

  it("keeps the comment but not the menu details with a no, and a new guest gets the answer too", async () => {
    const { venueId, eventId, slug } = await makeEventWithInvitation("No Answer Couple");
    // 0181: never more children than people.
    const guest = await addGuest(eventId, { party_size: 3, children_count: 2 });

    await submitRsvpBySlug(slug, {
      guestToken: guest.invite_token,
      status: "declined",
      partySize: 1,
      childrenCount: 5,
      comment: "Жал ни е",
    });
    const { data } = await admin.from("event_guests").select("*").eq("id", guest.id).single();
    expect(data).toMatchObject({ rsvp_status: "declined", rsvp_comment: "Жал ни е", party_size: 3, children_count: 2 });

    const unlisted = await submitRsvpBySlug(slug, { fullName: "Нов Гостин", status: "confirmed", partySize: 2, childrenCount: 1 });
    await resolveAnswer(eventId, unlisted.answerId!, { kind: "new" }, "couple");
    const { data: created } = await admin.from("event_guests").select("*").eq("event_id", eventId).eq("full_name", "Нов Гостин").single();
    expect(created).toMatchObject({ rsvp_status: "confirmed", party_size: 2, children_count: 1 });

    await admin.from("venues").delete().eq("id", venueId);
  });

  it("clears an emptied comment", async () => {
    const { venueId, eventId, slug } = await makeEventWithInvitation("Clear Comment Couple");
    const guest = await addGuest(eventId, { rsvp_comment: "стар коментар" });
    await submitRsvpBySlug(slug, { guestToken: guest.invite_token, status: "later", partySize: 1, comment: "   " });
    const { data } = await admin.from("event_guests").select("rsvp_comment").eq("id", guest.id).single();
    expect(data!.rsvp_comment).toBeNull();
    await admin.from("venues").delete().eq("id", venueId);
  });
});

describe("lib/couple/rsvp: the couple hears about changed answers (A11)", () => {
  const realFetch = globalThis.fetch;
  afterEach(() => {
    vi.restoreAllMocks();
    delete process.env.RESEND_API_KEY;
    delete process.env.EMAIL_FROM;
  });

  function mockResend(status = 200) {
    const sent: { to: string[]; subject: string; text: string }[] = [];
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      if (String(input).startsWith("https://api.resend.com/")) {
        sent.push(JSON.parse(String(init!.body)));
        return new Response("{}", { status });
      }
      return realFetch(input, init);
    });
    process.env.RESEND_API_KEY = "re_test";
    process.env.EMAIL_FROM = "Каде Сум <noreply@example.mk>";
    return sent;
  }

  async function eventWithCoupleEmail(email: string | null) {
    const made = await makeEventWithInvitation(`Notify ${Math.random()}`);
    await admin.from("events").update({ contact_email: email }).eq("id", made.eventId);
    return made;
  }

  it("emails the couple when a guest changes an earlier answer", async () => {
    const sent = mockResend();
    const { venueId, eventId, slug } = await eventWithCoupleEmail("couple@example.mk");
    const guest = await addGuest(eventId, { rsvp_status: "confirmed" });

    await submitRsvpBySlug(slug, { guestToken: guest.invite_token, status: "declined", partySize: 1, comment: "Се разболев" });

    const mine = sent.filter((m) => m.to[0] === "couple@example.mk");
    expect(mine).toHaveLength(1);
    expect(mine[0].subject).toBe("Промена на одговор: Петар Петровски");
    expect(mine[0].text).toContain("Потврден → Одбиен");
    expect(mine[0].text).toContain("Се разболев");
    await admin.from("venues").delete().eq("id", venueId);
  });

  it("stays quiet for a first answer, an unchanged answer, or no couple email", async () => {
    const sent = mockResend();
    const { venueId, eventId, slug } = await eventWithCoupleEmail("quiet@example.mk");
    const guest = await addGuest(eventId);
    await submitRsvpBySlug(slug, { guestToken: guest.invite_token, status: "confirmed", partySize: 2 });
    await submitRsvpBySlug(slug, { guestToken: guest.invite_token, status: "confirmed", partySize: 3 });
    expect(sent.filter((m) => m.to[0] === "quiet@example.mk")).toEqual([]);

    const noEmail = await eventWithCoupleEmail(null);
    const other = await addGuest(noEmail.eventId, { rsvp_status: "confirmed" });
    await submitRsvpBySlug(noEmail.slug, { guestToken: other.invite_token, status: "later", partySize: 1 });
    await admin.from("venues").delete().in("id", [venueId, noEmail.venueId]);
  });

  it("still saves the answer when the email fails", async () => {
    mockResend(500);
    const { venueId, eventId, slug } = await eventWithCoupleEmail("fail@example.mk");
    const guest = await addGuest(eventId, { rsvp_status: "confirmed" });
    await submitRsvpBySlug(slug, { guestToken: guest.invite_token, status: "later", partySize: 1 });
    const { data } = await admin.from("event_guests").select("rsvp_status").eq("id", guest.id).single();
    expect(data!.rsvp_status).toBe("later");
    await admin.from("venues").delete().eq("id", venueId);
  });
});


async function addMenus(venueId: string, eventId: string, names: string[]) {
  const ids: string[] = [];
  for (const name of names) {
    const { data: t } = await admin.from("menu_templates").insert({ venue_id: venueId, name }).select().single();
    await admin.from("event_menu_templates").insert({ event_id: eventId, menu_template_id: t!.id });
    ids.push(t!.id);
  }
  return ids;
}

async function storedCounts(guestId: string) {
  const { data } = await admin.from("event_guest_menu_counts").select("menu_template_id, count").eq("guest_id", guestId);
  return Object.fromEntries((data ?? []).map((r) => [r.menu_template_id, r.count]));
}

describe("lib/couple/rsvp: menu counts", () => {
  it("2+ menus: confirmed without complete counts is refused and nothing is written", async () => {
    const { venueId, eventId, slug } = await makeEventWithInvitation("Menu Refuse Couple");
    const [a, b] = await addMenus(venueId, eventId, ["А", "Б"]);
    const guest = await addGuest(eventId);

    await expect(submitRsvpBySlug(slug, { guestToken: guest.invite_token, status: "confirmed", partySize: 3 })).rejects.toThrow(
      "Изберете мени за сите 3 лица.",
    );
    await expect(
      submitRsvpBySlug(slug, { guestToken: guest.invite_token, status: "confirmed", partySize: 3, menuCounts: { [a]: 1, [b]: 1 } }),
    ).rejects.toThrow("Изберете мени за сите 3 лица.");
    const { data } = await admin.from("event_guests").select("rsvp_status, party_size").eq("id", guest.id).single();
    expect(data).toMatchObject({ rsvp_status: "invited", party_size: 1 });
    expect(await storedCounts(guest.id)).toEqual({});
    await admin.from("venues").delete().eq("id", venueId);
  });

  it("2+ menus: counts stored and read back, by token and by name", async () => {
    const { venueId, eventId, slug } = await makeEventWithInvitation("Menu Store Couple");
    const [a, b] = await addMenus(venueId, eventId, ["А", "Б"]);
    const guest = await addGuest(eventId);

    await submitRsvpBySlug(slug, { guestToken: guest.invite_token, status: "confirmed", partySize: 3, menuCounts: { [a]: 2, [b]: 1 } });
    expect(await storedCounts(guest.id)).toEqual({ [a]: 2, [b]: 1 });
    expect((await getInviteeByToken(slug, guest.invite_token))!.menuCounts).toEqual({ [a]: 2, [b]: 1 });

    // Changing the answer replaces the split.
    await submitRsvpBySlug(slug, { guestToken: guest.invite_token, status: "confirmed", partySize: 2, menuCounts: { [b]: 2 } });
    expect(await storedCounts(guest.id)).toEqual({ [b]: 2 });

    // A name that is not listed, added by the couple: the split comes with it.
    const unlisted = await submitRsvpBySlug(slug, { fullName: "Нов Гостин", status: "confirmed", partySize: 2, menuCounts: { [a]: 1, [b]: 1 } });
    await resolveAnswer(eventId, unlisted.answerId!, { kind: "new" }, "couple");
    const { data: created } = await admin.from("event_guests").select("id").eq("event_id", eventId).eq("full_name", "Нов Гостин").single();
    expect(await storedCounts(created!.id)).toEqual({ [a]: 1, [b]: 1 });
    await admin.from("venues").delete().eq("id", venueId);
  });

  it("1 menu: no counts stored, confirmed accepted", async () => {
    const { venueId, eventId, slug } = await makeEventWithInvitation("Menu One Couple");
    await addMenus(venueId, eventId, ["Једно"]);
    const guest = await addGuest(eventId);
    await submitRsvpBySlug(slug, { guestToken: guest.invite_token, status: "confirmed", partySize: 2 });
    const { data } = await admin.from("event_guests").select("rsvp_status").eq("id", guest.id).single();
    expect(data!.rsvp_status).toBe("confirmed");
    expect(await storedCounts(guest.id)).toEqual({});
    await admin.from("venues").delete().eq("id", venueId);
  });

  it("declined/later: the choice is kept (0181), a new yes replaces it", async () => {
    const { venueId, eventId, slug } = await makeEventWithInvitation("Menu Clear Couple");
    const [a, b] = await addMenus(venueId, eventId, ["А", "Б"]);
    const guest = await addGuest(eventId);
    await submitRsvpBySlug(slug, { guestToken: guest.invite_token, status: "confirmed", partySize: 2, menuCounts: { [a]: 1, [b]: 1 } });
    await submitRsvpBySlug(slug, { guestToken: guest.invite_token, status: "declined", partySize: 1 });
    expect(await storedCounts(guest.id)).toEqual({ [a]: 1, [b]: 1 });
    await submitRsvpBySlug(slug, { guestToken: guest.invite_token, status: "confirmed", partySize: 2, menuCounts: { [a]: 2 } });
    expect(await storedCounts(guest.id)).toEqual({ [a]: 2 });
    await submitRsvpBySlug(slug, { guestToken: guest.invite_token, status: "later", partySize: 1 });
    expect(await storedCounts(guest.id)).toEqual({ [a]: 2 });
    await admin.from("venues").delete().eq("id", venueId);
  });
});
