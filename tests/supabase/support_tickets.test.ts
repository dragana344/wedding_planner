// @vitest-environment node
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { createClient } from "@supabase/supabase-js";
import { submitVenueSupportTicket, listVenueSupportTickets } from "@/lib/venue/support";
import { submitCoupleSupportTicket, listCoupleSupportTickets } from "@/lib/couple/support";
import { getRequesterThread, replyAsRequester } from "@/lib/support/tickets";
import {
  countVenueUnreadCoupleTickets,
  forwardCoupleTicket,
  getVenueCoupleThread,
  listVenueCoupleTickets,
  replyAsVenue,
  setVenueCoupleTicketStatus,
} from "@/lib/support/venue-couple-tickets";
import { todayIn } from "@/lib/date";

const requireAdmin = vi.fn(async () => ({ adminUserId: "a", requestId: null }));
vi.mock("@/lib/admin/guard", () => ({ requireAdmin }));

const { listInbox, getInboxTicket, getAdminBadgeCounts, getContactMessage } = await import("@/lib/admin/queries");
const { supportTicketActionCore } = await import("@/lib/admin/support-actions-core");

const admin = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false } });
const stamp = Date.now();
let venueId: string;
let otherVenueId: string;
let eventId: string;
let adminUserId: string;
const ctx = () => ({ adminUserId, requestId: null });

/** What the inbox badge counts outside this file's venue. */
async function othersInInbox(): Promise<number> {
  const [contacts, tickets, stale, own] = await Promise.all([
    admin.from("contact_submissions").select("id", { count: "exact", head: true }).eq("status", "new"),
    admin.from("support_tickets").select("id", { count: "exact", head: true }).eq("awaiting_admin", true).neq("venue_id", venueId),
    admin.rpc("admin_stale_venue_ticket_ids", { p_today: todayIn() }),
    admin.from("support_tickets").select("id").eq("venue_id", venueId),
  ]);
  for (const res of [contacts, tickets, stale, own]) if (res.error) throw res.error;
  const ownIds = new Set(own.data!.map((t) => t.id));
  return contacts.count! + tickets.count! + (stale.data as string[]).filter((id) => !ownIds.has(id)).length;
}

/**
 * This file's own share of the inbox badge. The badge covers the whole
 * platform and other test files write to it in parallel, so a reading counts
 * only when nothing of theirs changed around it, and three in a row must agree
 * (a row of theirs can come and go within one reading).
 */
async function ownInboxBadge(): Promise<number> {
  let last: number | null = null;
  let agreeing = 0;
  for (let attempt = 0; attempt < 100; attempt++) {
    const before = await othersInInbox();
    const { inbox } = await getAdminBadgeCounts(adminUserId);
    if ((await othersInInbox()) !== before) continue;
    agreeing = inbox - before === last ? agreeing + 1 : 1;
    last = inbox - before;
    if (agreeing === 3) return last;
  }
  throw new Error("Gave up: the other tickets and messages never stopped changing");
}

beforeAll(async () => {
  venueId = (await admin.from("venues").insert({ name: `Support Venue ${stamp}` }).select("id").single()).data!.id;
  otherVenueId = (await admin.from("venues").insert({ name: `Other Support Venue ${stamp}` }).select("id").single()).data!.id;
  // Couples' tickets go to a venue that has someone to read them (a manager login).
  await admin.from("venue_managers").insert({ venue_id: venueId, name: "Горан", password_hash: "$2a$10$abcdefghijklmnopqrstuv", is_owner: true });
  eventId = (
    await admin.from("events").insert({ venue_id: venueId, couple_names: "Ана и Петар", event_date: "2028-06-01" }).select("id").single()
  ).data!.id;
  // support_ticket_messages.admin_user_id references a real Auth user.
  adminUserId = (
    await admin.auth.admin.createUser({ email: `support-admin-${stamp}@test.local`, password: "support-admin-1", email_confirm: true, app_metadata: { role: "platform_admin" } })
  ).data.user!.id;
});
afterAll(async () => {
  await admin.from("events").delete().eq("id", eventId);
  await admin.from("venues").delete().in("id", [venueId, otherVenueId]);
  await admin.auth.admin.deleteUser(adminUserId);
});

describe("support tickets: requester side", () => {
  it("a venue submits a ticket, new and waiting for the team, and sees it in its own list", async () => {
    const ticket = await submitVenueSupportTicket(venueId, { name: "Марко", problem: "Не работи", description: "Детали за проблемот" });
    expect(ticket).toMatchObject({ venueId, eventId: null, submittedBy: "venue", status: "new", requesterUnread: false });
    expect((await listVenueSupportTickets(venueId)).map((t) => t.id)).toContain(ticket.id);
  });

  it("a couple submits a ticket against their event's venue; it never shows among the venue's own tickets", async () => {
    const ticket = await submitCoupleSupportTicket(eventId, { name: "Ана", problem: "Прашање за мени", description: "Детали" });
    expect(ticket).toMatchObject({ venueId, eventId, submittedBy: "couple", status: "new", routedTo: "venue" });
    expect((await listCoupleSupportTickets(eventId)).map((t) => t.id)).toContain(ticket.id);
    expect((await listVenueSupportTickets(venueId)).map((t) => t.id)).not.toContain(ticket.id);
    expect(await getRequesterThread({ venueId }, ticket.id)).toBeNull();
    expect(await replyAsRequester({ venueId }, ticket.id, "туѓо")).toBeNull();
  });

  it("another venue can neither read nor reply to a venue's ticket", async () => {
    const ticket = await submitVenueSupportTicket(venueId, { name: "Марко", problem: "Приватно", description: "Детали" });
    expect(await getRequesterThread({ venueId: otherVenueId }, ticket.id)).toBeNull();
    expect(await replyAsRequester({ venueId: otherVenueId }, ticket.id, "туѓо")).toBeNull();
  });
});

describe("support tickets: the conversation", () => {
  it("admin reply → requester sees it as unread → opening clears it → requester follow-up puts it back in the queue", async () => {
    const ticket = await submitVenueSupportTicket(venueId, { name: "Марко", problem: "Разговор", description: "Првa порака" });

    await supportTicketActionCore.reply({ id: ticket.id, body: "Проверуваме." }, ctx());
    let row = (await admin.from("support_tickets").select("status, awaiting_admin, requester_unread").eq("id", ticket.id).single()).data!;
    // Replying to a new ticket starts it.
    expect(row).toEqual({ status: "in_progress", awaiting_admin: false, requester_unread: true });
    expect((await listVenueSupportTickets(venueId)).find((t) => t.id === ticket.id)?.requesterUnread).toBe(true);

    const thread = await getRequesterThread({ venueId }, ticket.id);
    expect(thread!.messages.map((m) => [m.author, m.body])).toEqual([["admin", "Проверуваме."]]);
    expect(thread!.ticket.requesterUnread).toBe(false);
    expect((await admin.from("support_tickets").select("requester_unread").eq("id", ticket.id).single()).data!.requester_unread).toBe(false);

    const result = await replyAsRequester({ venueId }, ticket.id, "Фала, уште еден детал.");
    expect(result!.message).toMatchObject({ author: "requester", body: "Фала, уште еден детал." });
    expect(result!.ticket.status).toBe("in_progress");
    row = (await admin.from("support_tickets").select("status, awaiting_admin, requester_unread").eq("id", ticket.id).single()).data!;
    expect(row.awaiting_admin).toBe(true);

    const adminView = await getInboxTicket(ticket.id);
    expect(adminView!.messages.map((m) => m.author)).toEqual(["admin", "requester"]);
    expect(adminView!.messages[0].adminEmail).toBe(`support-admin-${stamp}@test.local`);
  });

  it("a requester's reply on a solved ticket reopens it", async () => {
    const ticket = await submitVenueSupportTicket(venueId, { name: "Марко", problem: "Решено?", description: "Детали" });
    await supportTicketActionCore.setStatus({ id: ticket.id, status: "done" }, ctx());
    let row = (await admin.from("support_tickets").select("status, resolved_at, awaiting_admin").eq("id", ticket.id).single()).data!;
    expect(row.status).toBe("done");
    expect(row.resolved_at).not.toBeNull();
    expect(row.awaiting_admin).toBe(false);

    await replyAsRequester({ venueId }, ticket.id, "Пак не работи.");
    row = (await admin.from("support_tickets").select("status, resolved_at, awaiting_admin").eq("id", ticket.id).single()).data!;
    expect(row).toEqual({ status: "in_progress", resolved_at: null, awaiting_admin: true });
  });

  it("closing an already closed ticket again keeps when it was closed (the 6-month purge counts from it)", async () => {
    const ticket = await submitVenueSupportTicket(venueId, { name: "Марко", problem: "Затворено", description: "Детали" });
    await supportTicketActionCore.setStatus({ id: ticket.id, status: "done" }, ctx());
    await admin.from("support_tickets").update({ resolved_at: "2026-01-01T00:00:00+00:00" }).eq("id", ticket.id);
    await supportTicketActionCore.setStatus({ id: ticket.id, status: "done" }, ctx());
    const row = (await admin.from("support_tickets").select("status, resolved_at").eq("id", ticket.id).single()).data!;
    expect(row.status).toBe("done");
    expect(new Date(row.resolved_at!).toISOString()).toBe("2026-01-01T00:00:00.000Z");
  });

  it("reopening to 'new' puts the ticket back in the team's queue", async () => {
    const ticket = await submitVenueSupportTicket(venueId, { name: "Марко", problem: "Повторно", description: "Детали" });
    await supportTicketActionCore.setStatus({ id: ticket.id, status: "in_progress" }, ctx());
    expect((await admin.from("support_tickets").select("awaiting_admin").eq("id", ticket.id).single()).data!.awaiting_admin).toBe(false);
    await supportTicketActionCore.setStatus({ id: ticket.id, status: "new" }, ctx());
    expect((await admin.from("support_tickets").select("awaiting_admin").eq("id", ticket.id).single()).data!.awaiting_admin).toBe(true);
  });

  it("refuses an admin reply to a ticket that doesn't exist", async () => {
    await expect(supportTicketActionCore.reply({ id: "00000000-0000-4000-8000-000000000000", body: "x" }, ctx())).rejects.toThrow("Барањето не е пронајдено.");
  });
});

describe("support tickets: a couple's ticket goes to the venue first (0206)", () => {
  const flags = async (id: string) =>
    (await admin.from("support_tickets").select("status, routed_to, awaiting_admin, venue_unread, requester_unread, forwarded_by").eq("id", id).single()).data!;

  it("lands with the venue: marked new for the venue, not in the admin's queue, but listed for the admin as 'кај локалот'", async () => {
    // The admin badge counts awaiting_admin (other files add tickets in parallel, so no global count here).
    const beforeVenue = await countVenueUnreadCoupleTickets(venueId);
    const ticket = await submitCoupleSupportTicket(eventId, { name: "Ана", problem: `Паркинг ${stamp}`, description: "Има ли паркинг?" });
    expect(await flags(ticket.id)).toMatchObject({ routed_to: "venue", awaiting_admin: false, venue_unread: true });
    expect(await countVenueUnreadCoupleTickets(venueId)).toBe(beforeVenue + 1);
    // Another venue's count doesn't move.
    expect(await countVenueUnreadCoupleTickets(otherVenueId)).toBe(0);

    const listed = (await listVenueCoupleTickets(venueId)).find((t) => t.id === ticket.id);
    expect(listed).toMatchObject({ coupleNames: "Ана и Петар", eventDate: "2028-06-01", routing: "venue", venueUnread: true });
    const inboxRow = (await listInbox({})).find((r) => r.id === ticket.id);
    expect(inboxRow).toMatchObject({ routing: "venue", awaitingAdmin: false });
    expect((await listInbox({ routing: "venue" })).every((r) => r.routing === "venue")).toBe(true);
  });

  it("the venue opens it (clearing its marker) and answers with the person's name; the couple sees 'venue', never the name", async () => {
    const ticket = await submitCoupleSupportTicket(eventId, { name: "Ана", problem: "Мени", description: "Детали" });
    const opened = await getVenueCoupleThread(venueId, ticket.id);
    expect(opened!.ticket.venueUnread).toBe(false);
    expect((await flags(ticket.id)).venue_unread).toBe(false);

    const reply = await replyAsVenue(venueId, ticket.id, "Ќе ви се јавиме.", "Горан");
    expect(reply!.message).toMatchObject({ author: "venue", authorName: "Горан", body: "Ќе ви се јавиме." });
    expect(await flags(ticket.id)).toMatchObject({ status: "in_progress", requester_unread: true, venue_unread: false, awaiting_admin: false });

    const coupleView = await getRequesterThread({ eventId }, ticket.id);
    expect(coupleView!.messages).toEqual([expect.objectContaining({ author: "venue", body: "Ќе ви се јавиме." })]);
    expect(JSON.stringify(coupleView)).not.toContain("Горан");

    // The couple answers: back to the venue, still not the admin's.
    await replyAsRequester({ eventId }, ticket.id, "Фала!");
    expect(await flags(ticket.id)).toMatchObject({ venue_unread: true, awaiting_admin: false });

    const adminView = await getInboxTicket(ticket.id);
    expect(adminView!.messages.map((m) => [m.author, m.authorName])).toEqual([["venue", "Горан"], ["requester", null]]);
  });

  it("the venue closes and reopens it; a couple's follow-up reopens a closed one for the venue", async () => {
    const ticket = await submitCoupleSupportTicket(eventId, { name: "Ана", problem: "Затвори", description: "Детали" });
    expect(await setVenueCoupleTicketStatus(venueId, ticket.id, "done")).toMatchObject({ ok: true, ticket: { status: "done" } });
    expect((await admin.from("support_tickets").select("resolved_at").eq("id", ticket.id).single()).data!.resolved_at).not.toBeNull();
    expect(await setVenueCoupleTicketStatus(venueId, ticket.id, "in_progress")).toMatchObject({ ok: true, ticket: { status: "in_progress" } });
    await setVenueCoupleTicketStatus(venueId, ticket.id, "done");
    await replyAsRequester({ eventId }, ticket.id, "Пак прашање.");
    expect(await flags(ticket.id)).toMatchObject({ status: "in_progress", venue_unread: true, awaiting_admin: false });
  });

  it("the venue closing an already closed ticket again keeps when it was closed (the 6-month purge counts from it)", async () => {
    const ticket = await submitCoupleSupportTicket(eventId, { name: "Ана", problem: "Двапати затворено", description: "Детали" });
    await setVenueCoupleTicketStatus(venueId, ticket.id, "done");
    await admin.from("support_tickets").update({ resolved_at: "2026-01-01T00:00:00+00:00" }).eq("id", ticket.id);
    expect(await setVenueCoupleTicketStatus(venueId, ticket.id, "done")).toMatchObject({ ok: true, ticket: { status: "done" } });
    const row = (await admin.from("support_tickets").select("resolved_at").eq("id", ticket.id).single()).data!;
    expect(new Date(row.resolved_at!).toISOString()).toBe("2026-01-01T00:00:00.000Z");
  });

  it("forwarding: the admin sees it as new ('препратено'), the venue still reads and answers but no longer sets the status", async () => {
    const ticket = await submitCoupleSupportTicket(eventId, { name: "Ана", problem: "Препрати", description: "Детали" });
    const forwarded = await forwardCoupleTicket(venueId, ticket.id, "Горан");
    expect(forwarded).toMatchObject({ ok: true, ticket: { routing: "forwarded", forwardedBy: "Горан" } });
    // awaiting_admin is what the admin's inbox badge counts.
    expect(await flags(ticket.id)).toMatchObject({ routed_to: "admin", awaiting_admin: true, forwarded_by: "Горан" });
    expect((await listInbox({ routing: "forwarded" })).find((r) => r.id === ticket.id)).toMatchObject({ routing: "forwarded", awaitingAdmin: true });
    expect((await listInbox({ routing: "venue" })).some((r) => r.id === ticket.id)).toBe(false);
    expect((await getInboxTicket(ticket.id))!.ticket).toMatchObject({ routing: "forwarded", forwardedBy: "Горан" });

    // Twice is refused, and the first forwarder's name stays.
    expect(await forwardCoupleTicket(venueId, ticket.id, "Друг")).toMatchObject({ ok: false, status: 409 });
    expect((await flags(ticket.id)).forwarded_by).toBe("Горан");
    expect(await setVenueCoupleTicketStatus(venueId, ticket.id, "done")).toMatchObject({ ok: false, status: 409 });

    // The venue still follows it.
    expect((await listVenueCoupleTickets(venueId)).some((t) => t.id === ticket.id)).toBe(true);
    expect(await replyAsVenue(venueId, ticket.id, "Додаток од локалот.", "Горан")).not.toBeNull();
    // The admin answers: the couple and the venue both see it as new; the admin's queue clears.
    await getVenueCoupleThread(venueId, ticket.id);
    await supportTicketActionCore.reply({ id: ticket.id, body: "Решено од тимот." }, ctx());
    expect(await flags(ticket.id)).toMatchObject({ awaiting_admin: false, requester_unread: true, venue_unread: true });
    // A couple's follow-up goes back to the admin's queue, and the venue's.
    await replyAsRequester({ eventId }, ticket.id, "Фала.");
    expect(await flags(ticket.id)).toMatchObject({ awaiting_admin: true, venue_unread: true });
  });

  it("a forwarded closed ticket reopens", async () => {
    const ticket = await submitCoupleSupportTicket(eventId, { name: "Ана", problem: "Затворено па препратено", description: "Детали" });
    await setVenueCoupleTicketStatus(venueId, ticket.id, "done");
    await forwardCoupleTicket(venueId, ticket.id, "Горан");
    expect((await admin.from("support_tickets").select("status, resolved_at").eq("id", ticket.id).single()).data).toEqual({ status: "in_progress", resolved_at: null });
  });

  it("the admin can answer a ticket still with the venue, without taking it over", async () => {
    const ticket = await submitCoupleSupportTicket(eventId, { name: "Ана", problem: "Админ одговара", description: "Детали" });
    await getVenueCoupleThread(venueId, ticket.id);
    await supportTicketActionCore.reply({ id: ticket.id, body: "Поздрав од тимот." }, ctx());
    expect(await flags(ticket.id)).toMatchObject({ routed_to: "venue", awaiting_admin: false, requester_unread: true, venue_unread: true });
    // Reopening it to "new" doesn't put a venue's ticket in the admin's queue.
    await supportTicketActionCore.setStatus({ id: ticket.id, status: "new" }, ctx());
    expect(await flags(ticket.id)).toMatchObject({ status: "new", awaiting_admin: false });
  });

  it("another venue can't see, answer, close or forward it", async () => {
    const ticket = await submitCoupleSupportTicket(eventId, { name: "Ана", problem: "Туѓо", description: "Детали" });
    expect((await listVenueCoupleTickets(otherVenueId)).some((t) => t.id === ticket.id)).toBe(false);
    expect(await getVenueCoupleThread(otherVenueId, ticket.id)).toBeNull();
    expect(await replyAsVenue(otherVenueId, ticket.id, "туѓо", "Х")).toBeNull();
    expect(await setVenueCoupleTicketStatus(otherVenueId, ticket.id, "done")).toMatchObject({ ok: false, status: 404 });
    expect(await forwardCoupleTicket(otherVenueId, ticket.id, "Х")).toMatchObject({ ok: false, status: 404 });
    expect(await flags(ticket.id)).toMatchObject({ status: "new", routed_to: "venue", venue_unread: true });
    expect((await admin.from("support_ticket_messages").select("id").eq("ticket_id", ticket.id)).data).toEqual([]);
  });

  it("a couple's ticket from before 0206 (sent to the admin) and the venue's own tickets stay out of the venue's couple list", async () => {
    const legacy = (
      await admin
        .from("support_tickets")
        .insert({ venue_id: venueId, event_id: eventId, submitted_by: "couple", name: "Ана", problem: "Старо", description: "До тимот" })
        .select("id, routed_to")
        .single()
    ).data!;
    expect(legacy.routed_to).toBe("admin");
    const own = await submitVenueSupportTicket(venueId, { name: "Марко", problem: "Наше", description: "Детали" });
    const ids = (await listVenueCoupleTickets(venueId)).map((t) => t.id);
    expect(ids).not.toContain(legacy.id);
    expect(ids).not.toContain(own.id);
    expect(await getVenueCoupleThread(venueId, legacy.id)).toBeNull();
    expect(await forwardCoupleTicket(venueId, legacy.id, "Горан")).toMatchObject({ ok: false, status: 404 });
    expect((await listInbox({ routing: "admin" })).find((r) => r.id === legacy.id)).toMatchObject({ routing: "admin" });
  });

  // Review fix: a venue with no manager login can't read couples' tickets — they go to the admin.
  it("goes straight to the admin when the venue has no manager to read it", async () => {
    const noManagerEvent = (
      await admin.from("events").insert({ venue_id: otherVenueId, couple_names: "Без менаџер", event_date: "2028-07-01" }).select("id").single()
    ).data!.id as string;
    try {
      const ticket = await submitCoupleSupportTicket(noManagerEvent, { name: "Ана", problem: `Нема менаџер ${stamp}`, description: "Детали" });
      expect(ticket.routedTo).toBe("admin");
      expect(await flags(ticket.id)).toMatchObject({ routed_to: "admin", awaiting_admin: true, venue_unread: false });
      expect((await listInbox({})).find((r) => r.id === ticket.id)).toMatchObject({ routing: "admin", awaitingAdmin: true });
      expect((await listVenueCoupleTickets(otherVenueId)).map((t) => t.id)).not.toContain(ticket.id);
    } finally {
      await admin.from("events").delete().eq("id", noManagerEvent);
    }
  });

  // Review fix (0208): a venue's long or padded manager name never fails the answer or the forward.
  it("fits the manager's name (trimmed, at most 100 characters) on an answer and a forward", async () => {
    const long = "Д".repeat(150);
    const ticket = await submitCoupleSupportTicket(eventId, { name: "Ана", problem: "Долго име", description: "Детали" });
    const reply = await replyAsVenue(venueId, ticket.id, "Одговор", long);
    expect(reply!.message.authorName).toBe("Д".repeat(100));
    const padded = await replyAsVenue(venueId, ticket.id, "Уште еден", "   Ана   Петрова   ");
    expect(padded!.message.authorName).toBe("Ана Петрова");
    const forwarded = await forwardCoupleTicket(venueId, ticket.id, `   ${long}   `);
    expect(forwarded).toMatchObject({ ok: true });
    expect((await flags(ticket.id)).forwarded_by).toBe("Д".repeat(100));
    // Straight into the database too (the 0208 trigger): nothing but spaces becomes "Локалот".
    const raw = await admin.from("support_ticket_messages").insert({ ticket_id: ticket.id, author: "venue", author_name: "    ", body: "x" }).select("author_name").single();
    expect(raw.error).toBeNull();
    expect(raw.data!.author_name).toBe("Локалот");
  });

  // Review fix (0208): couples' tickets the venue left unanswered for over 3 days (Skopje dates).
  it("lists and counts tickets waiting at the venue for more than 3 days", async () => {
    const waiting = await submitCoupleSupportTicket(eventId, { name: "Ана", problem: `Чека ${stamp}`, description: "Детали" });
    const answered = await submitCoupleSupportTicket(eventId, { name: "Ана", problem: `Одговорено ${stamp}`, description: "Детали" });
    await replyAsVenue(venueId, answered.id, "Тука сме.", "Горан");
    const closed = await submitCoupleSupportTicket(eventId, { name: "Ана", problem: `Затворено ${stamp}`, description: "Детали" });
    await setVenueCoupleTicketStatus(venueId, closed.id, "done");
    const fresh = await submitCoupleSupportTicket(eventId, { name: "Ана", problem: `Свежо ${stamp}`, description: "Детали" });
    // 22:30 UTC on 01.01 is 23:30 in Skopje: still 01.01 there, so 05.01 is over 3 days later, 04.01 is not.
    const old = "2026-01-01T22:30:00Z";
    for (const t of [waiting, answered, closed]) await admin.from("support_tickets").update({ last_message_at: old }).eq("id", t.id);

    const stale = async (today: string) => ((await admin.rpc("admin_stale_venue_ticket_ids", { p_today: today })).data ?? []) as string[];
    expect(await stale("2026-01-04")).not.toContain(waiting.id);
    const ids = await stale("2026-01-05");
    expect(ids).toContain(waiting.id);
    for (const t of [answered, closed, fresh]) expect(ids).not.toContain(t.id);

    // The inbox filter and the badge use Skopje's today: 01.01.2026 is long past.
    const listed = (await listInbox({ routing: "stale" })).map((r) => r.id);
    expect(listed).toContain(waiting.id);
    for (const t of [answered, closed, fresh]) expect(listed).not.toContain(t.id);
    const before = await ownInboxBadge();
    await replyAsVenue(venueId, waiting.id, "Извинете за доцнењето.", "Горан");
    await admin.from("support_tickets").update({ last_message_at: old }).eq("id", waiting.id);
    expect((await listInbox({ routing: "stale" })).map((r) => r.id)).not.toContain(waiting.id);
    expect(await ownInboxBadge()).toBe(before - 1);
  });

  it("the database refuses a venue's own ticket routed to a venue, and a venue reply without a name", async () => {
    const bad = await admin.from("support_tickets").insert({ venue_id: venueId, submitted_by: "venue", routed_to: "venue", name: "M", problem: "P", description: "D" });
    expect(bad.error?.code).toBe("23514");
    const own = await submitVenueSupportTicket(venueId, { name: "Марко", problem: "Без име", description: "Детали" });
    const noName = await admin.from("support_ticket_messages").insert({ ticket_id: own.id, author: "venue", body: "x" });
    expect(noName.error?.code).toBe("23514");
    const forwardedNoName = await admin.from("support_tickets").insert({
      venue_id: venueId, event_id: eventId, submitted_by: "couple", forwarded_at: new Date().toISOString(), name: "А", problem: "P", description: "D",
    });
    expect(forwardedNoName.error?.code).toBe("23514");
  });
});

describe("support tickets: the admin inbox", () => {
  it("lists public messages and tickets together, filterable by source and status, with venue and couple names", async () => {
    await admin.from("contact_submissions").insert({ name: `Inbox Sender ${stamp}`, email: "inbox@test.local", message: "Здраво од формата" });

    const all = await listInbox({});
    const venueRow = all.find((r) => r.kind === "ticket" && r.venueName === `Support Venue ${stamp}` && r.source === "venue");
    const coupleRow = all.find((r) => r.kind === "ticket" && r.venueName === `Support Venue ${stamp}` && r.source === "couple");
    expect(venueRow).toBeDefined();
    expect(coupleRow?.coupleNames).toBe("Ана и Петар");
    expect(all.some((r) => r.kind === "contact" && r.from === `Inbox Sender ${stamp}`)).toBe(true);
    // Newest activity first.
    expect(all.map((r) => r.lastActivityAt)).toEqual([...all.map((r) => r.lastActivityAt)].sort().reverse());

    expect((await listInbox({ source: "public" })).every((r) => r.kind === "contact")).toBe(true);
    expect((await listInbox({ source: "couple" })).every((r) => r.source === "couple")).toBe(true);
    expect((await listInbox({ status: "done" })).every((r) => r.status === "done")).toBe(true);
    // An unknown filter value falls back to "all" rather than matching nothing.
    // Compared on this file's own rows: other test files add theirs in parallel.
    // Sorted by id: some share one activity time, and their order is not promised.
    const ownIds = (rows: typeof all) => rows.filter((r) => r.venueName === `Support Venue ${stamp}` || r.from === `Inbox Sender ${stamp}`).map((r) => r.id).sort();
    expect(ownIds(await listInbox({ source: "bogus", status: "bogus" }))).toEqual(ownIds(all));

    await admin.from("contact_submissions").delete().eq("name", `Inbox Sender ${stamp}`);
  });

  it("marks a demo request (0173) in the inbox subject and on the message", async () => {
    const { data } = await admin
      .from("contact_submissions")
      .insert({ name: `Demo Sender ${stamp}`, email: "demo@test.local", message: "Локал: Езеро\nГрад: Охрид\nТелефон: 070", kind: "demo" })
      .select("id")
      .single();
    const row = (await listInbox({ source: "public" })).find((r) => r.id === data!.id);
    expect(row?.subject).toBe("Барање за демо · Локал: Езеро · Град: Охрид · Телефон: 070");
    expect((await getContactMessage(data!.id))?.kind).toBe("demo");
    await admin.from("contact_submissions").delete().eq("id", data!.id);
  });

  it("the inbox badge counts new public messages plus tickets waiting for an answer", async () => {
    const before = await ownInboxBadge();
    const ticket = await submitVenueSupportTicket(venueId, { name: "Марко", problem: "Брои", description: "Детали" });
    expect(await ownInboxBadge()).toBe(before + 1);
    await supportTicketActionCore.reply({ id: ticket.id, body: "Одговор" }, ctx());
    expect(await ownInboxBadge()).toBe(before);
  });

  it("refuses the inbox when the admin guard refuses", async () => {
    const refusal = new Error("Admin access required.");
    requireAdmin.mockRejectedValueOnce(refusal);
    await expect(listInbox({})).rejects.toBe(refusal);
  });
});
