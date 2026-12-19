// @vitest-environment node
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { NextRequest } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { POST as rsvp } from "@/app/api/invite/[slug]/rsvp/route";
import { POST as greet } from "@/app/api/invite/[slug]/greetings/route";
import { POST as startVideo } from "@/app/api/invite/[slug]/greetings/video/route";
import { POST as identify } from "@/app/api/invite/[slug]/greetings/identify/route";
import { getInvitationGreetingState, issueGreetingTicket, issueNameGreetingTicket, readGreetingTicket, readNameGreetingTicket } from "@/lib/couple/invite-greetings";
import { listGreetingsForGuest } from "@/lib/couple/guest-greetings";
import { listAnswers, resolveAnswer } from "@/lib/couple/rsvp-answers";
import { drainStorageCleanupQueue } from "@/lib/storage-cleanup";

// 0151: greetings come back with the invitation. After an RSVP — any answer —
// the guest sends a message (and a video); each greeting belongs to the guest
// the answer was saved to, one per guest. On the default plan greetings,
// video greetings and personal links are on, and videos may be 30 s.

const url = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const admin = createClient(url, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false } });
const guestClient = createClient(url, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, { auth: { persistSession: false } });
const stamp = Date.now();
const slug = `greet${stamp}`.slice(0, 20);
const otherSlug = `greeto${stamp}`.slice(0, 20);
let venueId: string;
let eventId: string;
let otherEventId: string;
let anaId: string;
let anaToken: string;

const MP4 = Uint8Array.from([0, 0, 0, 0x18, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d, 0, 0, 2, 0, 0x69, 0x73, 0x6f, 0x6d, 0x6d, 0x70, 0x34, 0x31]);

function call(handler: typeof rsvp, invitationSlug: string, body: unknown) {
  const req = new NextRequest(`http://localhost/api/invite/${invitationSlug}`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-real-ip": `greet-${Math.random()}` },
    body: JSON.stringify(body),
  });
  return handler(req, { params: { slug: invitationSlug } });
}

async function answer(fullName: string, status: "confirmed" | "declined" | "later", invitationSlug = slug) {
  const res = await call(rsvp, invitationSlug, { full_name: fullName, status, party_size: 1 });
  expect(res.status).toBe(200);
  return (await res.json()).greeting as { ticket: string; sent: boolean };
}

beforeAll(async () => {
  venueId = (await admin.from("venues").insert({ name: `Greeting Venue ${stamp}` }).select("id").single()).data!.id;
  eventId = (await admin.from("events").insert({ venue_id: venueId, couple_names: "Ана и Марко", event_date: "2029-06-01" }).select("id").single()).data!.id;
  otherEventId = (await admin.from("events").insert({ venue_id: venueId, couple_names: "Други", event_date: "2029-07-01" }).select("id").single()).data!.id;
  await admin.from("event_invitations").insert([
    { event_id: eventId, template_id: "romantic-floral", public_slug: slug },
    { event_id: otherEventId, template_id: "romantic-floral", public_slug: otherSlug },
  ]);
  const ana = (await admin.from("event_guests").insert({ event_id: eventId, full_name: "Ана Петрова" }).select("id, invite_token").single()).data!;
  anaId = ana.id;
  anaToken = ana.invite_token;
});

afterAll(async () => {
  await admin.from("venues").delete().eq("id", venueId);
  await drainStorageCleanupQueue();
});

describe("greetings from the invitation", () => {
  it("shared link: a guest who says they are not coming can still send one; it shows on their card by name", async () => {
    const ticket = await answer("Ана Петрова", "declined");
    expect(ticket.sent).toBe(false);

    const res = await call(greet, slug, { ticket: ticket.ticket, message: "Жал ни е, честито!" });
    expect(res.status).toBe(200);
    const { data: row } = await admin.from("event_greetings").select("event_id, guest_id, rsvp_answer_id, first_name, last_name, message").eq("id", (await res.json()).id).single();
    // T0.6: typed on the shared link, so it belongs to the answer and not to the guest.
    expect(row).toEqual({ event_id: eventId, guest_id: null, rsvp_answer_id: expect.any(String), first_name: "Ана", last_name: "Петрова", message: "Жал ни е, честито!" });
    expect((await listGreetingsForGuest(eventId, anaId)).map((g) => g.message)).toEqual(["Жал ни е, честито!"]);

    const again = await call(greet, slug, { ticket: ticket.ticket, message: "Уште една" });
    expect(again.status).toBe(400);
    expect(await again.json()).toEqual({ error: "Веќе испративте честитка. Ви благодариме!" });
  });

  it("T0.6: a stranger answering and greeting under a guest's name never blocks the guest, and learns nothing about them", async () => {
    const body = { full_name: "Ана Петрова", status: "confirmed", party_size: 1 };
    const listed = await (await call(rsvp, slug, body)).json();
    const unlisted = await (await call(rsvp, slug, { ...body, full_name: `Непознат Гостин ${stamp}` })).json();
    for (const reply of [listed, unlisted]) {
      expect(Object.keys(reply).sort()).toEqual(["greeting", "ok", "remember"]);
      expect(reply.greeting).toEqual({ ticket: expect.stringMatching(/^a\./), sent: false });
      expect(JSON.stringify(reply)).not.toContain(anaId);
    }
    // Answering twice under one name shows a new id each time, listed or not.
    for (const reply of [listed, unlisted]) {
      const twice = await (await call(rsvp, slug, { ...body, full_name: reply === listed ? body.full_name : `Непознат Гостин ${stamp}` })).json();
      expect(twice.remember.split(".")[0]).not.toBe(reply.remember.split(".")[0]);
    }
    expect((await call(greet, slug, { ticket: listed.greeting.ticket, message: "Лажна" })).status).toBe(200);

    // Ana herself, on her personal link.
    expect(await getInvitationGreetingState(slug, anaToken)).toMatchObject({ sent: false });
    expect((await call(greet, slug, { guest_token: anaToken, message: "Од мене" })).status).toBe(200);
    expect((await call(greet, slug, { guest_token: anaToken, message: "И уште" })).status).toBe(400);
  });

  it("a name that is not listed (single word): the greeting waits with the answer and moves to the guest the couple adds", async () => {
    const ticket = await answer(`Мила${stamp}`, "later");
    const res = await call(greet, slug, { ticket: ticket.ticket, message: "Се гледаме!" });
    expect(res.status).toBe(200);
    const id = (await res.json()).id;
    const stored = async () => (await admin.from("event_greetings").select("guest_id, first_name, last_name").eq("id", id).single()).data;
    expect(await stored()).toEqual({ guest_id: null, first_name: `Мила${stamp}`, last_name: "" });
    const pending = (await listAnswers(eventId)).find((a) => a.fullName === `Мила${stamp}`)!;
    const mila = await resolveAnswer(eventId, pending.id, { kind: "new" }, "couple");
    expect(await stored()).toEqual({ guest_id: mila!.id, first_name: `Мила${stamp}`, last_name: "" });
  });

  it("refuses a greeting without a valid ticket or token: forged, from another invitation, or none", async () => {
    const forged = issueGreetingTicket(eventId, anaId).replace(/.$/, (c) => (c === "0" ? "1" : "0"));
    const otherTicket = await answer("Неко", "confirmed", otherSlug);
    for (const body of [{ ticket: forged }, { ticket: otherTicket.ticket }, { guest_token: "x".repeat(24) }]) {
      const res = await call(greet, slug, { ...body, message: "Здраво" });
      expect(res.status).toBe(400);
      expect(await res.json()).toEqual({ error: "Прво одговорете на поканата, па испратете честитка." });
    }
    expect((await call(greet, slug, { message: "Без ништо" })).status).toBe(400);
  });

  it("a ticket expires after a day", () => {
    const issued = issueGreetingTicket(eventId, anaId, Date.parse("2029-01-01T10:00:00Z"));
    expect(readGreetingTicket(eventId, issued, Date.parse("2029-01-02T09:59:00Z"))).toBe(anaId);
    expect(readGreetingTicket(eventId, issued, Date.parse("2029-01-02T10:01:00Z"))).toBeNull();
    expect(readGreetingTicket(otherEventId, issued, Date.parse("2029-01-01T11:00:00Z"))).toBeNull();
  });

  it("personal link: a greeting with a video within the package's 30 s", async () => {
    const marko = (await admin.from("event_guests").insert({ event_id: eventId, full_name: "Марко Марков" }).select("id, invite_token").single()).data!;
    const tooLong = await call(startVideo, slug, { guest_token: marko.invite_token, bytes: MP4.length, seconds: 31 });
    expect(tooLong.status).toBe(400);
    expect(await tooLong.json()).toEqual({ error: "Видеото е подолго од 30 секунди." });

    const start = await call(startVideo, slug, { guest_token: marko.invite_token, bytes: MP4.length, seconds: 20 });
    expect(start.status).toBe(200);
    const { path, token, bucket } = await start.json();
    const { error } = await guestClient.storage.from(bucket).uploadToSignedUrl(path, token, new Blob([MP4], { type: "video/mp4" }), { contentType: "video/mp4" });
    expect(error).toBeNull();

    const res = await call(greet, slug, { guest_token: marko.invite_token, message: "Среќно!", video_path: path });
    expect(res.status).toBe(200);
    const { data: row } = await admin.from("event_greetings").select("guest_id, video_path, video_bytes").eq("id", (await res.json()).id).single();
    expect(row!.guest_id).toBe(marko.id);
    expect(row!.video_path).toMatch(new RegExp(`^${eventId}/videos/.+\\.mp4$`));
    expect(row!.video_bytes).toBe(MP4.length);
    expect(await getInvitationGreetingState(slug, marko.invite_token)).toEqual({ enabled: true, videoSeconds: 30, sent: true });
  });

  it("the package decides: greetings off → 403; video greetings off → no video, text still fine", async () => {
    const { data: guest } = await admin.from("event_guests").insert({ event_id: eventId, full_name: "Пакет Тест" }).select("invite_token").single();
    await admin.from("event_feature_overrides").insert({ event_id: eventId, feature_key: "video_greetings", enabled: false });
    expect((await call(startVideo, slug, { guest_token: guest!.invite_token, bytes: 10, seconds: 5 })).status).toBe(403);
    expect(await getInvitationGreetingState(slug)).toEqual({ enabled: true, videoSeconds: 0, sent: false });

    await admin.from("event_feature_overrides").insert({ event_id: eventId, feature_key: "guest_greetings", enabled: false });
    const res = await call(greet, slug, { guest_token: guest!.invite_token, message: "Здраво" });
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ error: "Оваа функција не е вклучена во вашиот пакет." });
    expect((await getInvitationGreetingState(slug))!.enabled).toBe(false);
    await admin.from("event_feature_overrides").delete().eq("event_id", eventId);
  });

  describe("sending one before answering (0152)", () => {
    const reply = async (body: Record<string, unknown>) => {
      const res = await call(identify, slug, body);
      return { status: res.status, body: await res.json() };
    };

    // T0.6: no enumeration. Listed, unlisted, namesakes, already greeted: one and the same reply.
    it("shared link: every full name gets the same reply, with no guest in it", async () => {
      const listed = `Веќе на листата ${stamp}`;
      const guest = (await admin.from("event_guests").insert({ event_id: eventId, full_name: listed, phone: "070 987 654" }).select("id").single()).data!;
      const twin = `Близнак ${stamp}`;
      await admin.from("event_guests").insert([{ event_id: eventId, full_name: twin }, { event_id: eventId, full_name: twin }]);
      for (const name of [listed, twin, "Ана Петрова", `Никој Таков ${stamp}`]) {
        const { status, body } = await reply({ full_name: name });
        expect(status, name).toBe(200);
        expect(body, name).toEqual({ ticket: expect.stringMatching(/^n\./), sent: false });
        expect(readNameGreetingTicket(eventId, body.ticket)).toBe(name);
        expect(readGreetingTicket(eventId, body.ticket)).toBeNull();
      }
      expect(guest.id).toBeTruthy();
      const { count } = await admin.from("event_guests").select("id", { count: "exact", head: true }).eq("event_id", eventId).eq("full_name", `Никој Таков ${stamp}`);
      expect(count).toBe(0);
    });

    it("shared link: the greeting keeps the typed name, is tied to no guest, and doesn't use up the guest's own", async () => {
      const name = `Иван Иванов${stamp}`;
      const guest = (await admin.from("event_guests").insert({ event_id: eventId, full_name: name }).select("id, invite_token").single()).data!;
      const { body } = await reply({ full_name: name });
      const res = await call(greet, slug, { ticket: body.ticket, message: "Однапред честитки!" });
      expect(res.status).toBe(200);
      const { data: row } = await admin.from("event_greetings").select("guest_id, rsvp_answer_id, first_name, last_name").eq("id", (await res.json()).id).single();
      expect(row).toEqual({ guest_id: null, rsvp_answer_id: null, first_name: "Иван", last_name: `Иванов${stamp}` });
      expect((await listGreetingsForGuest(eventId, guest.id)).map((g) => g.message)).toEqual(["Однапред честитки!"]);
      expect((await call(greet, slug, { guest_token: guest.invite_token, message: "Од мојот линк" })).status).toBe(200);
    });

    it("a browser that already answered continues as that answer, one greeting each", async () => {
      const name = `Запомнет Гостин${stamp}`;
      const { remember, greeting } = await (await call(rsvp, slug, { full_name: name, status: "confirmed", party_size: 1 })).json();
      expect((await call(greet, slug, { ticket: greeting.ticket, message: "Честито!" })).status).toBe(200);
      const back = await reply({ full_name: name, remember });
      expect(back.body).toEqual({ ticket: expect.stringMatching(/^a\./), sent: true });
      expect((await call(greet, slug, { ticket: back.body.ticket, message: "Уште една" })).status).toBe(400);
      // Someone else answers under the same name later: the first browser still holds only its own answer.
      await admin.from("event_guests").insert({ event_id: eventId, full_name: `Иста Личност${stamp}` });
      const mine = { full_name: `Иста Личност${stamp}`, status: "confirmed", party_size: 1 };
      const first = await (await call(rsvp, slug, mine)).json();
      const later = await (await call(rsvp, slug, mine)).json();
      const id = (ticket: string) => ticket.split(".")[1];
      expect(id((await reply({ full_name: mine.full_name, remember: first.remember })).body.ticket)).toBe(id(first.greeting.ticket));
      expect(id(first.greeting.ticket)).not.toBe(id(later.greeting.ticket));
      // A forged or foreign token is only a typed name.
      expect((await reply({ full_name: name, remember: remember.replace(/.$/, (c: string) => (c === "0" ? "1" : "0")) })).body.ticket).toMatch(/^n\./);
    });

    it("asks for both names", async () => {
      expect(await reply({ full_name: "Ана" })).toEqual({ status: 400, body: { error: "Внесете име и презиме." } });
    });

    it("a name ticket works only on its own invitation, for a day, and unchanged", () => {
      const issued = issueNameGreetingTicket(eventId, "Ана Петрова", Date.parse("2029-01-01T10:00:00Z"));
      expect(readNameGreetingTicket(eventId, issued, Date.parse("2029-01-02T09:59:00Z"))).toBe("Ана Петрова");
      expect(readNameGreetingTicket(eventId, issued, Date.parse("2029-01-02T10:01:00Z"))).toBeNull();
      expect(readNameGreetingTicket(otherEventId, issued, Date.parse("2029-01-01T11:00:00Z"))).toBeNull();
      const renamed = issued.replace(/^n\.[^.]+/, `n.${Buffer.from("Марко Марков").toString("base64url")}`);
      expect(readNameGreetingTicket(eventId, renamed, Date.parse("2029-01-01T11:00:00Z"))).toBeNull();
    });

    it("personal link never needs identify: its token works the same before or after answering", async () => {
      const guest = (await admin.from("event_guests").insert({ event_id: eventId, full_name: "Пред одговор Лична" }).select("id, invite_token").single()).data!;
      expect(await getInvitationGreetingState(slug, guest.invite_token)).toEqual({ enabled: true, videoSeconds: 30, sent: false });
      const res = await call(greet, slug, { guest_token: guest.invite_token, message: "Пред да одговорам" });
      expect(res.status).toBe(200);
    });

    it("refuses a blank name, and an unknown invitation", async () => {
      expect((await call(identify, slug, { full_name: "   " })).status).toBe(400);
      expect((await call(identify, "no-such-invite", { full_name: "Неко" })).status).toBe(404);
    });
  });
});
