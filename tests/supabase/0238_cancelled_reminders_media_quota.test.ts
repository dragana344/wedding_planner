// @vitest-environment node
import { describe, it, expect, beforeAll, afterAll, afterEach, vi } from "vitest";
import { randomBytes, randomUUID } from "crypto";
import { createClient } from "@supabase/supabase-js";
import { findSeatByName } from "@/lib/couple/guest-page";
import { identifyGreetingSender, sendInvitationGreeting } from "@/lib/couple/invite-greetings";
import { getInvitationAlbumPath } from "@/lib/couple/invite-album";
import { upsertInvitation } from "@/lib/couple/invitations";
import { runReminderHeadsUps } from "@/lib/couple/reminder-heads-up";
import { runDueReminders } from "@/lib/couple/reminders";
import { submitRsvpBySlug } from "@/lib/couple/rsvp";
import { getAlbumByToken, getOrCreateAlbumToken, readAlbumToken } from "@/lib/media/album";
import { acceptVideo } from "@/lib/media/videos";
import { runMediaRetention, type RetentionNotify } from "@/lib/media/retention";

// T1.4 (0238, 0241): cancelled events are closed to guests, reminders are
// claimed only while still due, the album's quota holds under simultaneous
// confirms, and retention reaches greetings without an album.

const url = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const admin = createClient(url, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false } });
const venues: string[] = [];
let venueId: string;

async function newVenue(fields: Record<string, unknown> = {}) {
  const { data, error } = await admin.from("venues").insert({ name: "0238 Venue", ...fields }).select("id").single();
  if (error) throw error;
  venues.push(data.id);
  return data.id as string;
}
async function newEvent(fields: Record<string, unknown> = {}) {
  const { data, error } = await admin
    .from("events")
    .insert({ venue_id: venueId, couple_names: "Ана и Марко", event_date: "2028-07-20", created_at: "2026-01-01T00:00:00Z", ...fields })
    .select("id")
    .single();
  if (error) throw error;
  return data.id as string;
}
async function newGuest(eventId: string, fields: Record<string, unknown> = {}) {
  const { data, error } = await admin.from("event_guests").insert({ event_id: eventId, full_name: "Петар Петров", ...fields }).select("id, invite_token").single();
  if (error) throw error;
  return data as { id: string; invite_token: string };
}
const invite = async (eventId: string) => (await upsertInvitation(eventId, { template_id: "romantic-floral", message: null })).public_slug;

beforeAll(async () => {
  venueId = await newVenue();
});
afterAll(async () => {
  await admin.from("venues").delete().in("id", venues);
});

const realFetch = globalThis.fetch;
afterEach(() => {
  vi.restoreAllMocks();
  delete process.env.RESEND_API_KEY;
  delete process.env.EMAIL_FROM;
});
function mockResend(fails: (url: string) => boolean = () => false) {
  const sent: { to: string[]; subject: string; text: string }[] = [];
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    if (String(input).startsWith("https://api.resend.com/")) {
      sent.push(JSON.parse(String(init!.body)));
      return new Response("{}", { status: 200 });
    }
    if (fails(String(input instanceof Request ? input.url : input))) throw new Error("boom");
    return realFetch(input, init);
  });
  process.env.RESEND_API_KEY = "re_test";
  process.env.EMAIL_FROM = "Каде Си <noreply@example.mk>";
  return sent;
}

describe("claim_event_reminder", () => {
  const NOW = "2028-07-05T09:00:00Z"; // an hour after the default time
  const due = async (id: string, now = NOW) => ((await admin.rpc("due_event_reminders", { p_now: now })).data as { event_id: string }[]).some((r) => r.event_id === id);
  const claim = async (id: string, now = NOW) => (await admin.rpc("claim_event_reminder", { p_event_id: id, p_now: now })).data;

  it("refuses a reminder the couple postponed after the list was read", async () => {
    const id = await newEvent();
    expect(await due(id)).toBe(true);
    await admin.rpc("reminder_save", { p_event_id: id, p_send_at: "2028-07-12T08:00:00Z", p_enabled: true, p_confirmed_send_at: null, p_now: NOW });
    expect(await claim(id)).toBe(false);
    expect((await admin.from("event_reminders").select("status").eq("event_id", id).single()).data).toEqual({ status: "scheduled" });
    expect(await claim(id, "2028-07-12T08:00:00Z")).toBe(true);
  });

  it("refuses an event cancelled, moved or blocked in the meantime, and one not due yet", async () => {
    const cancelled = await newEvent();
    await admin.from("events").update({ status: "cancelled" }).eq("id", cancelled);
    expect(await claim(cancelled)).toBe(false);
    const moved = await newEvent();
    await admin.from("events").update({ event_date: "2028-09-20" }).eq("id", moved);
    expect(await claim(moved)).toBe(false);
    const blocked = await newEvent({ venue_id: await newVenue({ restriction: "blocked", restriction_reason: "тест" }) });
    expect(await due(blocked)).toBe(false);
    expect(await claim(blocked)).toBe(false);
    expect((await admin.from("event_reminders").select("event_id").in("event_id", [cancelled, moved, blocked])).data).toEqual([]);
  });

  it("a read-only venue's guests are reminded, but its couple gets no heads-up they cannot act on", async () => {
    const id = await newEvent({ venue_id: await newVenue({ restriction: "read_only", restriction_reason: "тест" }), contact_email: "ro@example.mk" });
    const sent = mockResend();
    await runReminderHeadsUps(new Date("2028-07-04T09:00:00Z"), "https://kadesi.mk");
    expect(sent.filter((m) => m.to[0] === "ro@example.mk")).toEqual([]);
    expect(await due(id)).toBe(true);
  });
});

describe("runDueReminders", () => {
  it("leaves out the link without an invitation or past the deadline, and one failing event does not stop the rest", async () => {
    const at = new Date("2029-03-10T10:00:00Z");
    const reminder = { send_at: "2029-03-10T09:00:00Z" };
    const open = await newEvent({ event_date: "2029-03-20", rsvp_deadline: "2029-03-15" });
    const closed = await newEvent({ event_date: "2029-03-20", rsvp_deadline: "2029-03-01" });
    const bare = await newEvent({ event_date: "2029-03-20", rsvp_deadline: "2029-03-15" });
    const broken = await newEvent({ event_date: "2029-03-20", rsvp_deadline: "2029-03-15" });
    const slug = await invite(open);
    await invite(closed);
    for (const [id, email] of [[open, "open@g.mk"], [closed, "closed@g.mk"], [bare, "bare@g.mk"], [broken, "broken@g.mk"]]) {
      await admin.from("event_reminders").insert({ event_id: id, ...reminder });
      await newGuest(id, { email, rsvp_status: "confirmed", added_manually: false });
    }
    const sent = mockResend((target) => target.includes(broken) && target.includes("/event_guests"));

    const runs = await runDueReminders(at, "https://kadesi.mk");
    const of = (id: string) => runs.find((r) => r.eventId === id);
    expect(of(broken)).toMatchObject({ error: true, sent: 0 });
    for (const id of [open, closed, bare]) expect(of(id)).toMatchObject({ sent: 1, failed: 0 });
    const text = (to: string) => sent.find((m) => m.to[0] === to)!.text;
    expect(text("open@g.mk")).toContain(`https://kadesi.mk/invite/${slug}?g=`);
    expect(text("closed@g.mk")).toContain("Рокот за одговор помина.");
    for (const to of ["closed@g.mk", "bare@g.mk"]) expect(text(to)).not.toContain("http");
  }, 30_000);
});

describe("a cancelled event is closed to guests", () => {
  it("album, greetings, seat lookup and answers", async () => {
    const eventId = await newEvent();
    const slug = await invite(eventId);
    const guest = await newGuest(eventId, { rsvp_status: "confirmed" });
    const token = await getOrCreateAlbumToken(eventId);
    expect(await getAlbumByToken(token)).not.toBeNull();
    expect((await findSeatByName(slug, "Петар Петров")).found).toBe(true);

    await admin.from("events").update({ status: "cancelled" }).eq("id", eventId);
    expect(await getAlbumByToken(token)).toBeNull();
    expect(await getInvitationAlbumPath(slug)).toBeNull();
    expect(await findSeatByName(slug, "Петар Петров")).toEqual({ found: false, seat: null });
    await expect(sendInvitationGreeting(slug, { guestToken: guest.invite_token }, { message: "Честито" })).rejects.toThrow("Настанот е откажан.");
    await expect(identifyGreetingSender(slug, { fullName: "Ана Петрова" })).rejects.toThrow("Настанот е откажан.");
    await expect(submitRsvpBySlug(slug, { guestToken: guest.invite_token, status: "declined", partySize: 1 })).rejects.toThrow("Настанот е откажан.");
  });
});

describe("answer changes reach the organizers too", () => {
  it("emails the contact address and every organizer with full access, once each", async () => {
    const eventId = await newEvent({ contact_email: "par@example.mk" });
    const slug = await invite(eventId);
    const guest = await newGuest(eventId, { rsvp_status: "confirmed" });
    const { error } = await admin.from("event_co_organizers").insert([
      { event_id: eventId, full_name: "Кума", email: "Kuma@example.mk", access: "full", side: null, username: `kuma-${randomUUID()}`, password_hash: "x" },
      { event_id: eventId, full_name: "Ана", email: "par@example.mk", access: "full", side: null, username: `ana-${randomUUID()}`, password_hash: "x" },
    ]);
    expect(error).toBeNull();
    const sent = mockResend();
    await submitRsvpBySlug(slug, { guestToken: guest.invite_token, status: "declined", partySize: 1 });
    expect(sent.map((m) => m.to[0]).sort()).toEqual(["Kuma@example.mk", "par@example.mk"]);
  });
});

describe("album quota and video length", () => {
  const MB = 1024 ** 2;
  it("two files confirmed at once cannot pass the limit together", async () => {
    const eventId = await newEvent();
    const add = () =>
      admin.rpc("add_event_photo", {
        p_id: randomUUID(), p_event_id: eventId, p_storage_path: `${eventId}/photos/${randomUUID()}.jpg`, p_bytes: 6 * MB, p_mime: "image/jpeg",
        p_width: null, p_height: null, p_uploader_name: null, p_uploader_device: null, p_limit: 10 * MB,
      });
    const results = await Promise.all([add(), add(), add(), add()]);
    expect(results.filter((r) => !r.error)).toHaveLength(1);
    expect(results.filter((r) => r.error).map((r) => r.error!.code)).toEqual(["MQ001", "MQ001", "MQ001"]);
    const greeting = await admin.rpc("add_event_greeting", {
      p_event_id: eventId, p_guest_id: null, p_rsvp_answer_id: null, p_first_name: "А", p_last_name: "Б", p_message: "Честито",
      p_video_path: `${eventId}/videos/${randomUUID()}.mp4`, p_video_bytes: 6 * MB, p_limit: 10 * MB,
    });
    expect(greeting.error?.code).toBe("MQ001");
  });

  it("refuses a video whose own header says it is longer than the package allows", async () => {
    const eventId = await newEvent();
    const be = (v: number) => [v >>> 24, (v >>> 16) & 255, (v >>> 8) & 255, v & 255];
    const box = (name: string, content: number[]) => [...be(content.length + 8), ...Array.from(name, (c) => c.charCodeAt(0)), ...content];
    const film = (seconds: number) =>
      Uint8Array.from([
        ...box("ftyp", Array.from("isom0000", (c) => c.charCodeAt(0))),
        ...box("moov", box("mvhd", [...Array(12).fill(0), ...be(1000), ...be(seconds * 1000), ...Array(80).fill(0)])),
      ]);
    const upload = async (seconds: number) => {
      const path = `pending/${eventId}/${randomUUID()}`;
      const { error } = await admin.storage.from("event-media").upload(path, new Blob([film(seconds)], { type: "video/mp4" }));
      expect(error).toBeNull();
      return path;
    };
    await expect(acceptVideo(eventId, await upload(95))).rejects.toThrow("Видеото е подолго од 30 секунди.");
    const ok = await acceptVideo(eventId, await upload(20));
    expect(ok.mime).toBe("video/mp4");
    await admin.storage.from("event-media").remove([ok.path]);
  });
});

describe("media retention", () => {
  it("warns the organizers too, purges greetings without an album, and an old invitation does not reopen the album", async () => {
    const eventId = await newEvent({ event_date: "2017-05-01", contact_email: "stari@ret.mk" });
    const onlyGreetings = await newEvent({ event_date: "2017-05-01", contact_email: "cestitki@ret.mk" });
    const slug = await invite(eventId);
    await admin.from("event_albums").insert({ event_id: eventId, public_token: randomBytes(18).toString("base64url") });
    await admin.from("event_co_organizers").insert({ event_id: eventId, full_name: "Кума", email: "kuma@ret.mk", access: "full", side: null, username: `kuma-${randomUUID()}`, password_hash: "x" });
    await admin.from("event_greetings").insert([eventId, onlyGreetings].map((event_id) => ({ event_id, first_name: "А", last_name: "Б", message: "Честито" })));
    const notify = vi.fn<RetentionNotify>(async () => {});
    const mine = () => notify.mock.calls.filter(([to]) => to.endsWith("@ret.mk")).map(([to, , , media]) => `${to} ${media}`).sort();
    const left = async (id: string) => (await admin.from("event_greetings").select("id").eq("event_id", id)).data!.length;

    await runMediaRetention({ days: 10, now: new Date("2017-06-01T10:00:00Z"), notify });
    expect(mine()).toEqual(["cestitki@ret.mk greetings", "kuma@ret.mk album", "stari@ret.mk album"]);
    expect(await left(onlyGreetings)).toBe(1);

    await runMediaRetention({ days: 10, now: new Date("2017-06-06T10:00:00Z"), notify });
    expect(mine()).toHaveLength(3);
    expect(await left(onlyGreetings)).toBe(0);
    expect(await left(eventId)).toBe(0);
    expect(await readAlbumToken(eventId)).toBeNull();

    expect(await getInvitationAlbumPath(slug)).toBeNull();
    expect(await readAlbumToken(eventId)).toBeNull();
  });
});

describe("0241: the staff login cannot read the managers' names", () => {
  it("neither from the table nor through venue_audit_people", async () => {
    const email = `audit-names-${Date.now()}@test.local`;
    const { data: user } = await admin.auth.admin.createUser({ email, password: "test-password-123", email_confirm: true });
    await admin.from("venue_staff").insert({ user_id: user.user!.id, venue_id: venueId });
    const { error } = await admin.from("audit_log").insert({ actor_type: "staff", action: "event_updated", venue_id: venueId, manager_name: "Горан" });
    expect(error).toBeNull();
    const staff = createClient(url, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, { auth: { persistSession: false } });
    await staff.auth.signInWithPassword({ email, password: "test-password-123" });
    for (const column of ["manager_name", "actor_name", "actor_id"]) expect((await staff.from("audit_log").select(column)).error?.code).toBe("42501");
    expect((await staff.from("audit_log").select("action, staff_name").eq("venue_id", venueId)).data).toEqual(expect.arrayContaining([{ action: "event_updated", staff_name: null }]));
    for (const fn of ["venue_audit_people", "venue_audit_staff_names"]) expect((await staff.rpc(fn, { p_venue_id: venueId })).error?.code).toBe("42501");
    await admin.auth.admin.deleteUser(user.user!.id);
  });
});
