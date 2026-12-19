import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { createClient } from "@supabase/supabase-js";
import { NextRequest } from "next/server";
import { StaleError } from "@/lib/api/stale";
import { createNote, updateNote } from "@/lib/couple/notes";
import { addAgendaItem, listAgendaItems, moveAgendaItem, updateAgendaItem } from "@/lib/couple/agenda";
import { getInvitation, upsertInvitation } from "@/lib/couple/invitations";
import { addGuest, getGuest, importGuests, setGuestMenuCounts, updateGuest, updateGuestStatus } from "@/lib/couple/guests";
import { recordCoupleAnswer } from "@/lib/couple/rsvp-answers";
import { submitRsvpBySlug } from "@/lib/couple/rsvp";
import * as noteRoute from "@/app/api/couple/notes/[id]/route";
import * as agendaRoute from "@/app/api/couple/agenda/[id]/route";
import * as invitationRoute from "@/app/api/couple/invitation/route";
import * as guestRoute from "@/app/api/couple/guests/[id]/route";
import * as answersRoute from "@/app/api/couple/guests/[id]/answers/route";
import * as importRoute from "@/app/api/couple/guests/import/route";

// 0202 (group D decision 3): two people editing the same note, guest, agenda
// item or invitation. The database moves updated_at on every real change, an
// edit sends the updated_at it loaded, and a save made from an older version
// is refused with HTTP 409 and the fresh row. Also decision 5e: the import
// names the guests it skipped.

const STALE = "Некој друг го измени ова во меѓувреме.";

const admin = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, {
  auth: { persistSession: false },
});
let venueId: string;

beforeAll(async () => {
  const { data } = await admin.from("venues").insert({ name: "0202 Concurrent Edits Venue" }).select("id").single();
  venueId = data!.id;
});
afterAll(async () => {
  await admin.from("venues").delete().eq("id", venueId);
});

async function newEvent(): Promise<string> {
  const { data, error } = await admin.from("events").insert({ venue_id: venueId, couple_names: "0202", event_date: "2099-08-01" }).select("id").single();
  if (error) throw error;
  return data!.id as string;
}

async function stamp(table: string, key: string, id: string): Promise<string> {
  const { data, error } = await admin.from(table).select("updated_at").eq(key, id).single();
  if (error) throw error;
  return data!.updated_at as string;
}

function call(
  handler: (request: NextRequest, context: { params: Promise<{ id: string }> }) => Promise<Response>,
  eventId: string,
  method: string,
  body: unknown,
  id = "",
) {
  return handler(
    new NextRequest(`http://localhost/api/couple/x/${id}`, {
      method,
      headers: { "x-couple-event-id": eventId, "content-type": "application/json" },
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ id }) },
  );
}

describe("0202: updated_at moves with real changes only", () => {
  it("a note: moved by a changed title or content, not by saving the same text", async () => {
    const eventId = await newEvent();
    const note = await createNote(eventId, { title: "Наслов", content: "Текст" });
    const same = await updateNote(eventId, note.id, { title: "Наслов", content: "Текст" });
    expect(same.updated_at).toBe(note.updated_at);
    const changed = await updateNote(eventId, note.id, { title: "Наслов", content: "Нов текст" });
    expect(Date.parse(changed.updated_at)).toBeGreaterThan(Date.parse(note.updated_at));
  });

  it("an agenda item: moved by its own fields, not by reordering", async () => {
    const eventId = await newEvent();
    const first = await addAgendaItem(eventId, { time: null, title: "Прво", location: null, address: null, map_url: null, notes: null });
    const second = await addAgendaItem(eventId, { time: null, title: "Второ", location: null, address: null, map_url: null, notes: null });
    expect(first.updated_at).toBeTruthy();

    const moved = await moveAgendaItem(eventId, second.id, "up");
    expect(moved.map((i) => i.title)).toEqual(["Второ", "Прво"]);
    expect(moved.find((i) => i.id === first.id)!.updated_at).toBe(first.updated_at);
    expect(moved.find((i) => i.id === second.id)!.updated_at).toBe(second.updated_at);

    const edited = await updateAgendaItem(eventId, first.id, { time: "18:00", title: "Прво", location: null, address: null, map_url: null, notes: null });
    expect(Date.parse(edited.updated_at!)).toBeGreaterThan(Date.parse(first.updated_at!));
  });

  it("the invitation: moved by the design or message, not by the photo", async () => {
    const eventId = await newEvent();
    const created = await upsertInvitation(eventId, { template_id: "romantic-floral", message: null });
    expect(created.updated_at).toBeTruthy();

    await admin.from("event_invitations").update({ photo_path: `${eventId}-1.jpg` }).eq("event_id", eventId);
    expect(await stamp("event_invitations", "event_id", eventId)).toBe(created.updated_at);

    const saved = await upsertInvitation(eventId, { template_id: "romantic-floral", message: "Ве очекуваме" });
    expect(Date.parse(saved.updated_at!)).toBeGreaterThan(Date.parse(created.updated_at!));
  });

  it("a guest: moved by their details, answer and menu split, not by sending bookkeeping; deleting still works", async () => {
    const eventId = await newEvent();
    const { data: menus } = await admin
      .from("menu_templates")
      .insert([
        { venue_id: venueId, name: "0202 Месо" },
        { venue_id: venueId, name: "0202 Посно" },
      ])
      .select("id");
    await admin.from("event_menu_templates").insert(menus!.map((m) => ({ event_id: eventId, menu_template_id: m.id })));
    const guest = await addGuest(eventId, { full_name: "Ана 0202", phone: null, party_size: 2, notes: null, side: null });
    expect(guest.updated_at).toBeTruthy();

    await admin.from("event_guests").update({ invitation_sent_at: new Date().toISOString(), invitation_channel: "viber", reminder_sent_at: new Date().toISOString() }).eq("id", guest.id);
    expect(await stamp("event_guests", "id", guest.id)).toBe(guest.updated_at);

    const confirmed = await updateGuestStatus(eventId, guest.id, "confirmed");
    expect(Date.parse(confirmed.updated_at!)).toBeGreaterThan(Date.parse(guest.updated_at!));

    // The split lives in event_guest_menu_counts; changing it moves the guest's stamp too.
    const split = await setGuestMenuCounts(eventId, guest.id, { [menus![0].id]: 1, [menus![1].id]: 1 });
    expect(Date.parse(split.updated_at!)).toBeGreaterThan(Date.parse(confirmed.updated_at!));

    // The counts cascade with the guest: their trigger finds no guest left to touch.
    const { error } = await admin.from("event_guests").delete().eq("id", guest.id);
    expect(error).toBeNull();
    const { data: left } = await admin.from("event_guest_menu_counts").select("guest_id").eq("guest_id", guest.id);
    expect(left).toEqual([]);
  });
});

describe("0204: a guest's menu split moves their stamp only when it changed", () => {
  async function eventWithMenus() {
    const eventId = await newEvent();
    const { data: menus } = await admin
      .from("menu_templates")
      .insert([
        { venue_id: venueId, name: "0204 Месо" },
        { venue_id: venueId, name: "0204 Посно" },
      ])
      .select("id");
    await admin.from("event_menu_templates").insert(menus!.map((m) => ({ event_id: eventId, menu_template_id: m.id })));
    return { eventId, meat: menus![0].id as string, lean: menus![1].id as string };
  }

  it("saving the split it already has leaves the stamp alone; a different split moves it", async () => {
    const { eventId, meat, lean } = await eventWithMenus();
    const guest = await addGuest(eventId, { full_name: "Ана 0204", phone: null, party_size: 3, notes: null, side: null });
    await updateGuestStatus(eventId, guest.id, "confirmed");
    const split = await setGuestMenuCounts(eventId, guest.id, { [meat]: 2, [lean]: 1 });

    const same = await setGuestMenuCounts(eventId, guest.id, { [meat]: 2, [lean]: 1 });
    expect(same.updated_at).toBe(split.updated_at);
    expect(same.menu_counts).toEqual({ [meat]: 2, [lean]: 1 });

    const changed = await setGuestMenuCounts(eventId, guest.id, { [meat]: 1, [lean]: 2 });
    expect(Date.parse(changed.updated_at!)).toBeGreaterThan(Date.parse(split.updated_at!));
    expect(changed.menu_counts).toEqual({ [meat]: 1, [lean]: 2 });

    // A menu dropped from the split: its row goes, the stamp moves.
    const one = await setGuestMenuCounts(eventId, guest.id, { [meat]: 3 });
    expect(Date.parse(one.updated_at!)).toBeGreaterThan(Date.parse(changed.updated_at!));
    expect(one.menu_counts).toEqual({ [meat]: 3 });
  });

  it("an answer recorded again with the same menus (the split is deleted and written back in one transaction) leaves the stamp alone", async () => {
    const { eventId, meat, lean } = await eventWithMenus();
    const guest = await addGuest(eventId, { full_name: "Борис 0204", phone: null, party_size: 2, notes: null, side: null });
    const answer = { status: "confirmed" as const, partySize: 2, menuCounts: { [meat]: 1, [lean]: 1 } };
    const first = await recordCoupleAnswer(eventId, guest.id, answer, "couple");
    expect(first.menu_counts).toEqual({ [meat]: 1, [lean]: 1 });

    const again = await recordCoupleAnswer(eventId, guest.id, answer, "couple", first.updated_at);
    expect(again.updated_at).toBe(first.updated_at);

    const other = await recordCoupleAnswer(eventId, guest.id, { ...answer, menuCounts: { [meat]: 2 } }, "couple", first.updated_at);
    expect(Date.parse(other.updated_at!)).toBeGreaterThan(Date.parse(first.updated_at!));
    expect(other.menu_counts).toEqual({ [meat]: 2 });
  });

  it("staff taking a menu off the venue still works, and the guests who had it are stamped", async () => {
    const { eventId, meat, lean } = await eventWithMenus();
    const a = await addGuest(eventId, { full_name: "Вера 0204", phone: null, party_size: 2, notes: null, side: null });
    const b = await addGuest(eventId, { full_name: "Горан 0204", phone: null, party_size: 1, notes: null, side: null });
    const c = await addGuest(eventId, { full_name: "Дана 0204", phone: null, party_size: 1, notes: null, side: null });
    for (const g of [a, b, c]) await updateGuestStatus(eventId, g.id, "confirmed");
    const before = {
      a: await setGuestMenuCounts(eventId, a.id, { [meat]: 1, [lean]: 1 }),
      b: await setGuestMenuCounts(eventId, b.id, { [lean]: 1 }),
      c: await setGuestMenuCounts(eventId, c.id, { [meat]: 1 }),
    };

    // One statement deletes rows of several guests (the cascade from the menu).
    const { error } = await admin.from("menu_templates").delete().eq("id", lean);
    expect(error).toBeNull();

    const after = { a: await getGuest(eventId, a.id), b: await getGuest(eventId, b.id), c: await getGuest(eventId, c.id) };
    expect(after.a.menu_counts).toEqual({ [meat]: 1 });
    expect(after.b.menu_counts).toEqual({});
    expect(Date.parse(after.a.updated_at!)).toBeGreaterThan(Date.parse(before.a.updated_at!));
    expect(Date.parse(after.b.updated_at!)).toBeGreaterThan(Date.parse(before.b.updated_at!));
    // The guest who never had that menu is not touched.
    expect(after.c.updated_at).toBe(before.c.updated_at);
  });
});

describe("0204: the guest's version is checked by the write itself", () => {
  it("two plain edits from the same version at the same moment: one lands, the other is refused", async () => {
    const eventId = await newEvent();
    for (let round = 0; round < 3; round++) {
      const guest = await addGuest(eventId, { full_name: `Двајца ${round}`, phone: null, party_size: 2, notes: null, side: null });
      const edit = { phone: null, party_size: 2, notes: null, side: null };
      const results = await Promise.allSettled([
        updateGuest(eventId, guest.id, { ...edit, full_name: "Прв" }, guest.updated_at),
        updateGuest(eventId, guest.id, { ...edit, full_name: "Втор" }, guest.updated_at),
      ]);
      const won = results.filter((r) => r.status === "fulfilled");
      const lost = results.filter((r): r is PromiseRejectedResult => r.status === "rejected");
      expect(won).toHaveLength(1);
      expect(lost).toHaveLength(1);
      expect(lost[0].reason).toBeInstanceOf(StaleError);
      const now = await getGuest(eventId, guest.id);
      expect(now.full_name).toBe((won[0] as PromiseFulfilledResult<{ full_name: string }>).value.full_name);
      expect((lost[0].reason as StaleError<{ full_name: string }>).current.full_name).toBe(now.full_name);
    }
  });

  it("two recorded answers from the same version at the same moment: one lands, the other is refused and writes no history", async () => {
    const eventId = await newEvent();
    for (let round = 0; round < 3; round++) {
      const guest = await addGuest(eventId, { full_name: `Одговор ${round}`, phone: null, party_size: 1, notes: null, side: null });
      const results = await Promise.allSettled([
        recordCoupleAnswer(eventId, guest.id, { status: "declined", partySize: 1 }, "couple", guest.updated_at),
        recordCoupleAnswer(eventId, guest.id, { status: "later", partySize: 1 }, "couple", guest.updated_at),
      ]);
      const lost = results.filter((r): r is PromiseRejectedResult => r.status === "rejected");
      expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
      expect(lost).toHaveLength(1);
      expect(lost[0].reason).toBeInstanceOf(StaleError);
      const { data: history } = await admin.from("event_rsvp_answers").select("status").eq("guest_id", guest.id);
      expect(history).toHaveLength(1);
      expect((await getGuest(eventId, guest.id)).rsvp_status).toBe(history![0].status);
    }
  });

  it("apply_couple_rsvp_answer is for the server only", async () => {
    const anon = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, { auth: { persistSession: false } });
    const { error } = await anon.rpc("apply_couple_rsvp_answer", {
      p_event_id: venueId, p_guest_id: venueId, p_answer: { status: "declined" }, p_record: null, p_expected_updated_at: new Date().toISOString(),
    });
    expect(error?.code).toBe("42501");
  });

  it("a smaller party for a guest who has not confirmed drops a split that no longer fits — only once the save itself landed", async () => {
    const eventId = await newEvent();
    const { data: menus } = await admin.from("menu_templates").insert([{ venue_id: venueId, name: "0204 А" }, { venue_id: venueId, name: "0204 Б" }]).select("id");
    await admin.from("event_menu_templates").insert(menus!.map((m) => ({ event_id: eventId, menu_template_id: m.id })));
    const guest = await addGuest(eventId, { full_name: "Ева 0204", phone: null, party_size: 3, notes: null, side: null });
    await updateGuestStatus(eventId, guest.id, "confirmed");
    await setGuestMenuCounts(eventId, guest.id, { [menus![0].id]: 2, [menus![1].id]: 1 });
    const later = await updateGuestStatus(eventId, guest.id, "later");
    const edit = { full_name: "Ева 0204", phone: null, party_size: 1, notes: null, side: null };

    // From an older version: refused, and the split is still there.
    await expect(updateGuest(eventId, guest.id, edit, guest.updated_at)).rejects.toBeInstanceOf(StaleError);
    expect(Object.keys((await getGuest(eventId, guest.id)).menu_counts)).toHaveLength(2);

    const saved = await updateGuest(eventId, guest.id, edit, later.updated_at);
    expect(saved).toMatchObject({ party_size: 1, menu_counts: {} });
    // What comes back is the guest's latest version: the next save from it goes through.
    await expect(updateGuest(eventId, guest.id, { ...edit, notes: "ок" }, saved.updated_at)).resolves.toMatchObject({ notes: "ок" });
  });
});

describe("0202: a save made from an older version is refused", () => {
  it("notes: lib throws StaleError with the fresh note; the route answers 409 and changes nothing", async () => {
    const eventId = await newEvent();
    const note = await createNote(eventId, { title: "Наслов", content: "Прва верзија" });
    const theirs = await updateNote(eventId, note.id, { title: "Наслов", content: "Нивна верзија" }, note.updated_at);

    await expect(updateNote(eventId, note.id, { title: "Наслов", content: "Моја верзија" }, note.updated_at)).rejects.toBeInstanceOf(StaleError);

    const res = await call(noteRoute.PATCH, eventId, "PATCH", { title: "Наслов", content: "Моја верзија", updated_at: note.updated_at }, note.id);
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: STALE, current: theirs });
    const { data: stored } = await admin.from("event_notes").select("content").eq("id", note.id).single();
    expect(stored!.content).toBe("Нивна верзија");

    // With the fresh version it goes through; without any version nothing is checked (older tabs).
    const ok = await call(noteRoute.PATCH, eventId, "PATCH", { title: "Наслов", content: "Моја верзија", updated_at: theirs.updated_at }, note.id);
    expect(ok.status).toBe(200);
    expect((await ok.json()).content).toBe("Моја верзија");
    const unchecked = await call(noteRoute.PATCH, eventId, "PATCH", { title: "Наслов", content: "Без верзија" }, note.id);
    expect(unchecked.status).toBe(200);
  });

  it("notes: a note someone deleted meanwhile says so", async () => {
    const eventId = await newEvent();
    const note = await createNote(eventId, { title: null, content: "Ќе исчезне" });
    await admin.from("event_notes").delete().eq("id", note.id);
    const res = await call(noteRoute.PATCH, eventId, "PATCH", { title: null, content: "Мое", updated_at: note.updated_at }, note.id);
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "Белешката повеќе не постои." });
  });

  it("agenda: 409 with the fresh item; a reorder in between does not make the form stale", async () => {
    const eventId = await newEvent();
    const input = { time: null, title: "Вечера", location: null, address: null, map_url: null, notes: null };
    const item = await addAgendaItem(eventId, input);
    const other = await addAgendaItem(eventId, { ...input, title: "Торта" });

    await moveAgendaItem(eventId, other.id, "up");
    const afterMove = await call(agendaRoute.PATCH, eventId, "PATCH", { ...input, title: "Свечена вечера", updated_at: item.updated_at }, item.id);
    expect(afterMove.status).toBe(200);
    const theirs = await afterMove.json();

    const res = await call(agendaRoute.PATCH, eventId, "PATCH", { ...input, title: "Моја вечера", updated_at: item.updated_at }, item.id);
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: STALE, current: theirs });
    expect((await listAgendaItems(eventId)).find((i) => i.id === item.id)!.title).toBe("Свечена вечера");
  });

  it("invitation: 409 with the fresh invitation, the design and message left as the other person saved them", async () => {
    const eventId = await newEvent();
    const first = await upsertInvitation(eventId, { template_id: "romantic-floral", message: "Прва" });
    const theirs = await upsertInvitation(eventId, { template_id: "romantic-floral", message: "Нивна" }, first.updated_at);

    const res = await call(invitationRoute.PUT as never, eventId, "PUT", { template_id: "romantic-floral", message: "Моја", updated_at: first.updated_at });
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: STALE, current: theirs });
    expect((await getInvitation(eventId))!.message).toBe("Нивна");

    const ok = await call(invitationRoute.PUT as never, eventId, "PUT", { template_id: "romantic-floral", message: "Моја", updated_at: theirs.updated_at });
    expect(ok.status).toBe(200);
  });

  it("guests: the plain edit is refused after someone else's change; the quick status toggle is never checked", async () => {
    const eventId = await newEvent();
    const guest = await addGuest(eventId, { full_name: "Ана Петрова", phone: null, party_size: 2, notes: null, side: null });
    const edit = { full_name: "Ана Петрова-Илиева", phone: "070111222", party_size: 2, notes: null, side: null };

    await updateGuest(eventId, guest.id, { ...edit, full_name: "Ана П." }, guest.updated_at);
    await expect(updateGuest(eventId, guest.id, edit, guest.updated_at)).rejects.toBeInstanceOf(StaleError);

    const res = await call(guestRoute.PATCH, eventId, "PATCH", { ...edit, updated_at: guest.updated_at }, guest.id);
    expect(res.status).toBe(409);
    const body = await res.json();
    expect(body.error).toBe(STALE);
    expect(body.current).toMatchObject({ id: guest.id, full_name: "Ана П." });
    expect((await getGuest(eventId, guest.id)).full_name).toBe("Ана П.");

    // A status toggle sends no version and always goes through.
    const toggle = await call(guestRoute.PATCH, eventId, "PATCH", { type: "status", rsvp_status: "declined" }, guest.id);
    expect(toggle.status).toBe(200);

    const ok = await call(guestRoute.PATCH, eventId, "PATCH", { ...edit, updated_at: (await toggle.json()).updated_at }, guest.id);
    expect(ok.status).toBe(200);
    expect((await ok.json()).full_name).toBe("Ана Петрова-Илиева");
  });

  it("guests: 'Внеси одговор' is refused after the guest answered meanwhile — and the guest's own answer never is", async () => {
    const eventId = await newEvent();
    const invitation = await upsertInvitation(eventId, { template_id: "romantic-floral", message: null });
    const guest = await addGuest(eventId, { full_name: "Марко Марков", phone: null, party_size: 1, notes: null, side: null });

    // The couple changes the guest, then the guest answers through their own
    // link: nothing about the couple's change can refuse it.
    await updateGuest(eventId, guest.id, { full_name: "Марко Марков", phone: "071", party_size: 1, notes: null, side: null });
    await submitRsvpBySlug(invitation.public_slug, { fullName: "Марко Марков", status: "confirmed", partySize: 3, guestToken: guest.invite_token });
    const answered = await getGuest(eventId, guest.id);
    expect(answered).toMatchObject({ rsvp_status: "confirmed", party_size: 3 });
    expect(Date.parse(answered.updated_at!)).toBeGreaterThan(Date.parse(guest.updated_at!));

    // The couple's form, opened before that answer, is refused with the guest as they are now.
    await expect(recordCoupleAnswer(eventId, guest.id, { status: "declined", partySize: 1 }, "couple", guest.updated_at)).rejects.toBeInstanceOf(StaleError);
    const res = await call(answersRoute.POST, eventId, "POST", { status: "declined", updated_at: guest.updated_at }, guest.id);
    expect(res.status).toBe(409);
    const body = await res.json();
    expect(body.error).toBe(STALE);
    expect(body.current).toMatchObject({ id: guest.id, rsvp_status: "confirmed", party_size: 3 });
    expect((await getGuest(eventId, guest.id)).rsvp_status).toBe("confirmed");

    const ok = await call(answersRoute.POST, eventId, "POST", { status: "declined", updated_at: body.current.updated_at }, guest.id);
    expect(ok.status).toBe(200);
    expect((await ok.json()).rsvp_status).toBe("declined");
  });

  it("refuses the edits in the read-only period after the event, before any version check", async () => {
    const eventId = await newEvent();
    const note = await createNote(eventId, { title: null, content: "Спомен" });
    const res = await noteRoute.PATCH(
      new NextRequest(`http://localhost/api/couple/notes/${note.id}`, {
        method: "PATCH",
        headers: { "x-couple-event-id": eventId, "x-couple-access-phase": "memories", "content-type": "application/json" },
        body: JSON.stringify({ title: null, content: "Промена", updated_at: note.updated_at }),
      }),
      { params: Promise.resolve({ id: note.id }) },
    );
    expect(res.status).toBe(403);
  });
});

describe("guest import names the skipped guests (group D decision 5e)", () => {
  const csv = (names: string[]) => `Име и презиме\n${names.join("\n")}\n`;

  it("returns the names already on the list (and repeated in the file), in the file's order", async () => {
    const eventId = await newEvent();
    await addGuest(eventId, { full_name: "Ана Петрова", phone: null, party_size: 1, notes: null, side: null });

    const res = await call(importRoute.POST as never, eventId, "POST", { csv: csv(["ана петрова", "Марко Марков", "Марко Марков", "Ива Илиева"]) });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ imported: 2, skipped: 2, skippedNames: ["ана петрова", "Марко Марков"] });
  });

  it("returns the first 30 names and counts the rest", async () => {
    const eventId = await newEvent();
    const names = Array.from({ length: 34 }, (_, i) => `Гостин ${String(i + 1).padStart(2, "0")}`);
    await importGuests(eventId, names.map((full_name) => ({ full_name, phone: null, email: null, side: null, party_size: 1 })));

    const again = await importGuests(eventId, names.map((full_name) => ({ full_name, phone: null, email: null, side: null, party_size: 1 })));
    expect(again.imported).toBe(0);
    expect(again.skipped).toBe(34);
    expect(again.skippedNames).toEqual(names.slice(0, 30));
  });

  it("still refuses the whole file, by line and reason, when a row is bad", async () => {
    const eventId = await newEvent();
    const res = await call(importRoute.POST as never, eventId, "POST", { csv: "Име и презиме;Лица\nАна;2\n;1\nМарко;0\n" });
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "Ред 3: Недостасува име. Ред 4: Бројот на лица мора да е од 1 до 100." });
  });
});
