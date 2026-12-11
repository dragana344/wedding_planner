// @vitest-environment node
// D4 + D2: an agenda item's photo on the public invitation, only for a viewer who may see the item.
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { createClient } from "@supabase/supabase-js";
import { addAgendaItem, type AgendaItem } from "@/lib/couple/agenda";
import { createAgendaPhotoUpload, confirmAgendaPhotoUpload } from "@/lib/couple/agenda-photo";
import { upsertInvitation, getInvitationBySlug } from "@/lib/couple/invitations";
import { inviteAgendaPhotoUrl } from "@/lib/couple/invite-agenda-photo";
import { invitationForGuest } from "@/lib/couple/invitation-program";

const admin = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64");
const input = (title: string, audience: "restaurant" | "all_day") => ({ time: null, title, location: null, address: null, map_url: null, notes: null, audience });

let venueId: string;
let eventA: string;
let eventB: string;
let slugA: string;
let slugB: string;
let restaurant: AgendaItem;
let allDay: AgendaItem;
let noPhoto: AgendaItem;
let otherEventItem: AgendaItem;
let allDayGuest: string;
let restaurantGuest: string;

async function withPhoto(eventId: string, item: AgendaItem) {
  const up = await createAgendaPhotoUpload(eventId, item.id);
  expect((await admin.storage.from(up.bucket).uploadToSignedUrl(up.path, up.token, PNG, { contentType: "image/png" })).error).toBeNull();
  return confirmAgendaPhotoUpload(eventId, item.id, up.path);
}

beforeAll(async () => {
  venueId = (await admin.from("venues").insert({ name: "Invite Photo Venue" }).select("id").single()).data!.id;
  const mk = async (names: string) =>
    (await admin.from("events").insert({ venue_id: venueId, couple_names: names, event_date: "2027-04-01" }).select("id").single()).data!.id as string;
  eventA = await mk("Invite Photo A");
  eventB = await mk("Invite Photo B");
  slugA = (await upsertInvitation(eventA, { template_id: "elegant-gold", message: null })).public_slug;
  slugB = (await upsertInvitation(eventB, { template_id: "elegant-gold", message: null })).public_slug;
  restaurant = await withPhoto(eventA, await addAgendaItem(eventA, input("Вечера", "restaurant")));
  allDay = await withPhoto(eventA, await addAgendaItem(eventA, input("Подготовки", "all_day")));
  noPhoto = await addAgendaItem(eventA, input("Без слика", "restaurant"));
  otherEventItem = await withPhoto(eventB, await addAgendaItem(eventB, input("Туѓа", "restaurant")));
  const g = async (name: string, attendance: string) =>
    (await admin.from("event_guests").insert({ event_id: eventA, full_name: name, attendance }).select("invite_token").single()).data!.invite_token as string;
  allDayGuest = await g("Целодневен", "all_day");
  restaurantGuest = await g("Ресторан", "restaurant_only");
});

afterAll(async () => {
  await admin.from("venues").delete().eq("id", venueId);
});

describe("inviteAgendaPhotoUrl", () => {
  it("shared link: only the restaurant item's photo", async () => {
    const url = await inviteAgendaPhotoUrl(slugA, restaurant.id, null);
    expect(url).toBeTruthy();
    expect((await fetch(url!)).status).toBe(200);
    expect(await inviteAgendaPhotoUrl(slugA, allDay.id, null)).toBeNull();
  });

  it("personal link, restaurant_only guest: same as the shared link", async () => {
    expect(await inviteAgendaPhotoUrl(slugA, restaurant.id, restaurantGuest)).toBeTruthy();
    expect(await inviteAgendaPhotoUrl(slugA, allDay.id, restaurantGuest)).toBeNull();
  });

  it("personal link, all_day guest: both photos (when the package has personal links)", async () => {
    expect(await inviteAgendaPhotoUrl(slugA, restaurant.id, allDayGuest)).toBeTruthy();
    expect(await inviteAgendaPhotoUrl(slugA, allDay.id, allDayGuest)).toBeTruthy();
  });

  it("looks the same (null) for no photo, another event's item, an unknown slug and a token of another event", async () => {
    expect(await inviteAgendaPhotoUrl(slugA, noPhoto.id, allDayGuest)).toBeNull();
    expect(await inviteAgendaPhotoUrl(slugA, otherEventItem.id, allDayGuest)).toBeNull();
    expect(await inviteAgendaPhotoUrl(slugB, allDay.id, allDayGuest)).toBeNull();
    expect(await inviteAgendaPhotoUrl("no-such-slug", restaurant.id, null)).toBeNull();
    // A token that is not this event's guest is just the shared link: still no hidden photo.
    expect(await inviteAgendaPhotoUrl(slugB, otherEventItem.id, allDayGuest)).toBeTruthy();
    expect(await inviteAgendaPhotoUrl(slugA, allDay.id, "x".repeat(30))).toBeNull();
  });

  it("the invitation as the page hands it on carries photo flags and ids, never a photo_path", async () => {
    const invitation = await getInvitationBySlug(slugA);
    const view = invitationForGuest(invitation!, "all_day");
    // (the invitation's own cover photo_path is a separate, existing field; the agenda items carry none)
    const json = JSON.stringify(view.agenda);
    expect(json).not.toContain("photo_path");
    expect(json).not.toContain(`${eventA}/agenda`);
    expect(view.agenda.find((i) => i.title === "Вечера")).toMatchObject({ photo: true, id: restaurant.id });
    expect(view.agenda.find((i) => i.title === "Без слика")?.photo).toBe(false);
    expect(invitationForGuest(invitation!, null).agenda.map((i) => i.title)).not.toContain("Подготовки");
  });
});
