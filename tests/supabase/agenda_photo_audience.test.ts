// @vitest-environment node
// 0211 (group D): an agenda item's optional photo and its audience, and a guest's attendance.
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { randomUUID } from "crypto";
import { createClient } from "@supabase/supabase-js";
import { INVALID_MEDIA_UPLOAD_ERROR, UNSUPPORTED_MEDIA_ERROR } from "@/lib/media/photos";
import { AGENDA_ITEM_GONE_ERROR, addAgendaItem, updateAgendaItem, type AgendaItem } from "@/lib/couple/agenda";
import { createAgendaPhotoUpload, confirmAgendaPhotoUpload, removeAgendaPhoto, agendaPhotoViewUrl } from "@/lib/couple/agenda-photo";

const admin = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);

// A 1x1 PNG.
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64");
const input = (title: string) => ({ time: null, title, location: null, address: null, map_url: null, notes: null });
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

let venueId: string;
let eventA: string;
let eventB: string;
let itemA: AgendaItem;
let itemB: AgendaItem;

async function row(id: string) {
  const { data, error } = await admin.from("event_agenda_items").select("*").eq("id", id).single();
  if (error) throw error;
  return data;
}

beforeAll(async () => {
  venueId = (await admin.from("venues").insert({ name: "Agenda Photo Venue" }).select("id").single()).data!.id;
  const mk = async (names: string) =>
    (await admin.from("events").insert({ venue_id: venueId, couple_names: names, event_date: "2027-03-01" }).select("id").single()).data!.id as string;
  eventA = await mk("Photo Couple A");
  eventB = await mk("Photo Couple B");
  itemA = await addAgendaItem(eventA, input("Ставка А"));
  itemB = await addAgendaItem(eventB, input("Ставка Б"));
});

afterAll(async () => {
  await admin.from("venues").delete().eq("id", venueId);
});

describe("audience (0211)", () => {
  it("defaults to restaurant, can be set on create and edit, and is kept when an edit leaves it out", async () => {
    expect(itemA.audience).toBe("restaurant");
    expect(itemA.photo_path).toBeNull();
    const allDay = await addAgendaItem(eventA, { ...input("Подготовка"), audience: "all_day" });
    expect(allDay.audience).toBe("all_day");
    const kept = await updateAgendaItem(eventA, allDay.id, input("Подготовка 2"), allDay.updated_at);
    expect(kept.audience).toBe("all_day");
    const changed = await updateAgendaItem(eventA, allDay.id, { ...input("Подготовка 2"), audience: "restaurant" }, kept.updated_at);
    expect(changed.audience).toBe("restaurant");
  });

  it("refuses other values for audience, attendance and an over-long photo_path", async () => {
    expect((await admin.from("event_agenda_items").update({ audience: "everyone" }).eq("id", itemA.id)).error?.code).toBe("23514");
    expect((await admin.from("event_agenda_items").update({ photo_path: "x".repeat(301) }).eq("id", itemA.id)).error?.code).toBe("23514");
    const guest = await admin.from("event_guests").insert({ event_id: eventA, full_name: "Гостин" }).select("id, attendance").single();
    expect(guest.data!.attendance).toBe("all_day");
    expect((await admin.from("event_guests").update({ attendance: "never" }).eq("id", guest.data!.id)).error?.code).toBe("23514");
    expect((await admin.from("event_guests").update({ attendance: "restaurant_only" }).eq("id", guest.data!.id)).error).toBeNull();
  });
});

describe("agenda photo (0211)", () => {
  it("does not reach another event's item: no upload, confirm, link or removal", async () => {
    await expect(createAgendaPhotoUpload(eventA, itemB.id)).rejects.toThrow(AGENDA_ITEM_GONE_ERROR);
    const pendingA = `pending/${eventA}/${randomUUID()}`;
    await admin.storage.from("event-media-uploads").upload(pendingA, PNG, { contentType: "image/png" });
    await expect(confirmAgendaPhotoUpload(eventA, itemB.id, pendingA)).rejects.toThrow(AGENDA_ITEM_GONE_ERROR);
    // A staging path of the other event is refused for its own item too.
    await expect(confirmAgendaPhotoUpload(eventA, itemA.id, `pending/${eventB}/${randomUUID()}`)).rejects.toThrow(INVALID_MEDIA_UPLOAD_ERROR);
    await expect(removeAgendaPhoto(eventA, itemB.id)).rejects.toThrow(AGENDA_ITEM_GONE_ERROR);
    await expect(agendaPhotoViewUrl(eventA, itemB.id)).rejects.toThrow(AGENDA_ITEM_GONE_ERROR);
    expect((await row(itemB.id)).photo_path).toBeNull();
    await admin.storage.from("event-media-uploads").remove([pendingA]);
  });

  it("uploads, confirms (idempotently), serves through a signed link, and removes", async () => {
    const upload = await createAgendaPhotoUpload(eventA, itemA.id);
    expect(upload.path.startsWith(`pending/${eventA}/`)).toBe(true);
    expect(upload.bucket).toBe("event-media-uploads");
    const put = await admin.storage.from(upload.bucket).uploadToSignedUrl(upload.path, upload.token, PNG, { contentType: "image/png" });
    expect(put.error).toBeNull();

    const before = await row(itemA.id);
    await wait(20);
    const confirmed = await confirmAgendaPhotoUpload(eventA, itemA.id, upload.path);
    expect(confirmed.photo_path).toMatch(new RegExp(`^${eventA}/agenda/[0-9a-f-]{36}\\.png$`));
    // The photo does not move the item's version.
    expect(confirmed.updated_at).toBe(before.updated_at);
    // Same upload again: same answer, nothing added.
    expect((await confirmAgendaPhotoUpload(eventA, itemA.id, upload.path)).photo_path).toBe(confirmed.photo_path);

    const url = await agendaPhotoViewUrl(eventA, itemA.id);
    expect(url).toBeTruthy();
    expect((await fetch(url!)).status).toBe(200);

    const removed = await removeAgendaPhoto(eventA, itemA.id);
    expect(removed.photo_path).toBeNull();
    expect(await agendaPhotoViewUrl(eventA, itemA.id)).toBeNull();
  });

  it("refuses a file that is not an image and deletes it", async () => {
    const upload = await createAgendaPhotoUpload(eventA, itemA.id);
    await admin.storage.from(upload.bucket).uploadToSignedUrl(upload.path, upload.token, Buffer.from("<svg xmlns='http://www.w3.org/2000/svg'/>"), { contentType: "image/png" });
    await expect(confirmAgendaPhotoUpload(eventA, itemA.id, upload.path)).rejects.toThrow(UNSUPPORTED_MEDIA_ERROR);
    expect((await row(itemA.id)).photo_path).toBeNull();
    const { data } = await admin.storage.from(upload.bucket).list(`pending/${eventA}`);
    expect((data ?? []).map((o) => o.name)).not.toContain(upload.path.split("/").pop());
  });

  it("queues the file for deletion when the item is deleted, and does not move updated_at for a photo change but does for the title", async () => {
    const item = await addAgendaItem(eventA, input("За бришење"));
    const path = `${eventA}/agenda/${randomUUID()}.png`;
    const t0 = (await row(item.id)).updated_at;
    await wait(20);
    await admin.from("event_agenda_items").update({ photo_path: path }).eq("id", item.id);
    expect((await row(item.id)).updated_at).toBe(t0);
    await wait(20);
    await admin.from("event_agenda_items").update({ title: "Ново име" }).eq("id", item.id);
    expect((await row(item.id)).updated_at).not.toBe(t0);

    await admin.from("event_agenda_items").delete().eq("id", item.id);
    const { data } = await admin.from("storage_cleanup_queue").select("bucket, path").eq("path", path);
    expect(data).toEqual([{ bucket: "event-media", path }]);
    await admin.from("storage_cleanup_queue").delete().eq("path", path);
  });
});
