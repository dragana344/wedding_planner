import "server-only";
import { randomBytes, randomUUID } from "crypto";
import { createServiceRoleClient } from "@/lib/supabase/service-role";
import { IMAGE_SNIFF_BYTES, sniffImageType } from "@/lib/image-type";
import { drainStorageCleanupQueue } from "@/lib/storage-cleanup";
import { placesOf, type ProgramDish, type ProgramItem, type ProgramLocation } from "@/lib/couple/invitation-program";
import { getEventMenus } from "@/lib/couple/menu";
import { eventHasFeature } from "@/lib/entitlements/server";
import { getVenueBranding } from "@/lib/venue/branding";
import { StaleError } from "@/lib/api/stale";

export interface Invitation {
  event_id: string;
  template_id: string;
  message: string | null;
  /** 0222: the couple's own font / palette on top of the template; null is the template's own. */
  font_id?: string | null;
  palette_id?: string | null;
  photo_path: string | null;
  public_slug: string;
  /** 0202: the version of the design and message — sent back with a save, so a stale one is refused. The photo does not move it. */
  updated_at?: string;
}

export interface InvitationInput {
  template_id: string;
  message: string | null;
  /** Left out: unchanged. null: back to the template's own. */
  font_id?: string | null;
  palette_id?: string | null;
}

const COLUMNS = "event_id, template_id, message, font_id, palette_id, photo_path, public_slug, updated_at";
export const INVITATION_PHOTO_BUCKET = "invitation-photos";
const BUCKET = INVITATION_PHOTO_BUCKET;

function generateSlug(): string {
  return randomBytes(9).toString("base64url");
}

export async function getInvitation(eventId: string): Promise<Invitation | null> {
  const client = createServiceRoleClient();
  const { data, error } = await client.from("event_invitations").select(COLUMNS).eq("event_id", eventId).maybeSingle();
  if (error) throw error;
  return data;
}

/**
 * Saves the design and the message (creating the invitation the first time).
 * `loadedUpdatedAt` is the `updated_at` the editor loaded: the save lands
 * only on that version (checked in the same statement), otherwise a
 * StaleError carries the invitation as it is now.
 */
export async function upsertInvitation(eventId: string, input: InvitationInput, loadedUpdatedAt?: string | null): Promise<Invitation> {
  const client = createServiceRoleClient();
  const existing = await getInvitation(eventId);
  if (existing) {
    let query = client.from("event_invitations").update(input).eq("event_id", eventId);
    if (loadedUpdatedAt) query = query.eq("updated_at", loadedUpdatedAt);
    const { data, error } = await query.select(COLUMNS).maybeSingle();
    if (error) throw error;
    if (data) return data;
    const current = await getInvitation(eventId);
    if (current) throw new StaleError(current);
    throw new Error("Поканата повеќе не постои.");
  }
  const { data, error } = await client
    .from("event_invitations")
    .insert({ event_id: eventId, ...input, public_slug: generateSlug() })
    .select(COLUMNS)
    .single();
  if (error) throw error;
  return data;
}

export function getInvitationPhotoUrl(photoPath: string | null): string | null {
  if (!photoPath) return null;
  const { data } = createServiceRoleClient().storage.from(BUCKET).getPublicUrl(photoPath);
  return data.publicUrl;
}

const UPLOAD_PREFIX = "uploads";
const UPLOAD_PATH = /^uploads\/[0-9a-f-]{36}\/[0-9a-f-]{36}$/;
export const UNSUPPORTED_PHOTO_ERROR = "Датотеката не е поддржана слика. Изберете JPEG, PNG, WebP, GIF или AVIF.";
export const INVALID_UPLOAD_ERROR = "Неважечко прикачување.";

/**
 * SEC-005, step 1: a one-time signed upload for a server-chosen staging path,
 * so the photo goes from the browser straight to Storage (Vercel caps function
 * request bodies at 4.5 MB). The bucket enforces image content types and the
 * 50 MB limit (migration 0040).
 */
export async function createInvitationPhotoUpload(eventId: string): Promise<{ path: string; token: string }> {
  const path = `${UPLOAD_PREFIX}/${eventId}/${randomUUID()}`;
  const { data, error } = await createServiceRoleClient().storage.from(BUCKET).createSignedUploadUrl(path);
  if (error) throw error;
  return { path: data.path, token: data.token };
}

/** Pauses before each retry of the read below. */
const HEAD_READ_RETRY_MS = [300, 1000];

/**
 * First bytes of a stored object, without downloading the whole photo. A
 * storage server under load sometimes answers this read with an error just
 * after a large upload (seen on CI with a 20 MB photo); retried twice before
 * the upload is called invalid, so a couple isn't told their photo failed.
 */
async function readObjectHead(path: string): Promise<Uint8Array | null> {
  for (let attempt = 0; ; attempt++) {
    const head = await readObjectHeadOnce(path);
    if (head || attempt >= HEAD_READ_RETRY_MS.length) return head;
    await new Promise((resolve) => setTimeout(resolve, HEAD_READ_RETRY_MS[attempt]));
  }
}

async function readObjectHeadOnce(path: string): Promise<Uint8Array | null> {
  const { data, error } = await createServiceRoleClient().storage.from(BUCKET).createSignedUrl(path, 60);
  if (error) return null;
  const response = await fetch(data.signedUrl, { headers: { Range: `bytes=0-${IMAGE_SNIFF_BYTES - 1}` }, cache: "no-store" }).catch(() => null);
  if (!response || !response.ok || !response.body) return null;
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let length = 0;
  while (length < IMAGE_SNIFF_BYTES) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    length += value.length;
  }
  // Not awaited: under Next.js's patched fetch, cancelling a body that already
  // delivered what was asked for never settles, which hung the confirm request.
  void reader.cancel().catch(() => {});
  const head = new Uint8Array(Math.min(length, IMAGE_SNIFF_BYTES));
  let offset = 0;
  for (const chunk of chunks) {
    const take = Math.min(chunk.length, head.length - offset);
    head.set(chunk.subarray(0, take), offset);
    offset += take;
    if (offset >= head.length) break;
  }
  return head;
}

/**
 * SEC-005, step 2: check the uploaded bytes really are a supported image,
 * then move it to its final name (extension from the sniffed type, never the
 * file name) and point the invitation at it. Anything else is deleted. The
 * previous photo is queued for deletion by migration 0038's trigger.
 */
export async function confirmInvitationPhotoUpload(eventId: string, uploadPath: string): Promise<string> {
  if (!UPLOAD_PATH.test(uploadPath) || !uploadPath.startsWith(`${UPLOAD_PREFIX}/${eventId}/`)) {
    throw new Error(INVALID_UPLOAD_ERROR);
  }
  const client = createServiceRoleClient();
  const head = await readObjectHead(uploadPath);
  if (!head) throw new Error(INVALID_UPLOAD_ERROR);

  const extension = sniffImageType(head);
  if (!extension) {
    await client.storage.from(BUCKET).remove([uploadPath]);
    throw new Error(UNSUPPORTED_PHOTO_ERROR);
  }

  const finalPath = `${eventId}-${Date.now()}.${extension}`;
  const { error: moveError } = await client.storage.from(BUCKET).move(uploadPath, finalPath);
  if (moveError) throw moveError;
  const { error } = await client.from("event_invitations").update({ photo_path: finalPath }).eq("event_id", eventId);
  if (error) throw error;
  await drainStorageCleanupQueue().catch(() => {}); // the replaced photo; the daily cron retries on failure
  return finalPath;
}

/** Takes the photo off the invitation (the file is queued for deletion by the trigger). Without one there is nothing to do. */
export async function removeInvitationPhoto(eventId: string): Promise<void> {
  const { error } = await createServiceRoleClient().from("event_invitations").update({ photo_path: null }).eq("event_id", eventId);
  if (error) throw error;
  await drainStorageCleanupQueue().catch(() => {}); // the daily cron retries on failure
}

export interface PublicInvitation {
  couple_names: string;
  event_date: string;
  start_time: string | null;
  event_type: string;
  venue_name: string;
  room_names: string[];
  template_id: string;
  message: string | null;
  /** 0222: the couple's font / palette on top of the template (null: the template's own). */
  font_id?: string | null;
  palette_id?: string | null;
  photo_path: string | null;
  /**
   * A14: the programme guests see (agenda without the couple's notes). As
   * loaded it holds every item; the page narrows it for the guest with
   * `invitationForGuest` before it reaches a client component (D4).
   */
  agenda: ProgramItem[];
  locations: ProgramLocation[];
  /** Each of the event's menus with its dishes (A14). */
  menus: { id: string; name: string; dishes: ProgramDish[] }[];
  /** The package includes seating: show "Каде седам?" / "Мојата маса" (default true). */
  seating_enabled?: boolean;
  /** The hosting venue's logo, when its plan includes branding (0087). */
  venue_logo_url?: string | null;
}

export async function getInvitationBySlug(slug: string): Promise<PublicInvitation | null> {
  const client = createServiceRoleClient();
  const { data: invitation, error } = await client
    .from("event_invitations")
    .select("event_id, template_id, message, font_id, palette_id, photo_path")
    .eq("public_slug", slug)
    .maybeSingle();
  if (error) throw error;
  if (!invitation) return null;
  return buildPublicInvitation(invitation);
}

/**
 * The invitation exactly as guests get it, for the couple's live preview: the
 * saved design if there is one, the default template before the first save.
 * Narrow it with `invitationForGuest(…, null)` before it reaches the browser.
 */
export async function getInvitationPreviewBase(eventId: string): Promise<PublicInvitation | null> {
  const saved = await getInvitation(eventId);
  return buildPublicInvitation({
    event_id: eventId,
    template_id: saved?.template_id ?? "romantic-floral",
    message: saved?.message ?? null,
    font_id: saved?.font_id ?? null,
    palette_id: saved?.palette_id ?? null,
    photo_path: saved?.photo_path ?? null,
  });
}

/** Where the invitation photos are served from, so the editor can show a photo as soon as it is uploaded. */
export function getInvitationPhotoUrlPrefix(): string {
  const { data } = createServiceRoleClient().storage.from(BUCKET).getPublicUrl("x");
  return data.publicUrl.slice(0, -1);
}

async function buildPublicInvitation(invitation: {
  event_id: string;
  template_id: string;
  message: string | null;
  font_id: string | null;
  palette_id: string | null;
  photo_path: string | null;
}): Promise<PublicInvitation | null> {
  const client = createServiceRoleClient();
  const { data: event } = await client
    .from("events")
    .select("couple_names, event_date, start_time, event_type, venue_id, event_rooms(rooms(name))")
    .eq("id", invitation.event_id)
    .single();
  if (!event) return null;

  const { data: venue } = await client.from("venues").select("name").eq("id", event.venue_id).single();
  const roomNames = ((event.event_rooms ?? []) as { rooms: { name: string } | { name: string }[] | null }[])
    .map((r) => (Array.isArray(r.rooms) ? r.rooms[0]?.name : r.rooms?.name))
    .filter((n): n is string => Boolean(n));

  const [agenda, menus, seatingEnabled, branding] = await Promise.all([
    client.from("event_agenda_items").select("id, time, title, location, address, map_url, audience, photo_path").eq("event_id", invitation.event_id).order("sort_order").limit(100),
    getEventMenus(invitation.event_id),
    eventHasFeature(invitation.event_id, "seating"),
    getVenueBranding(event.venue_id),
  ]);
  if (agenda.error) throw agenda.error;
  return {
    couple_names: event.couple_names,
    event_date: event.event_date,
    start_time: event.start_time,
    event_type: event.event_type,
    agenda: agenda.data.map((item) => ({
      id: item.id,
      photo: Boolean(item.photo_path), // never the path itself
      time: item.time ? String(item.time).slice(0, 5) : null,
      title: item.title,
      location: item.location,
      address: item.address,
      map_url: item.map_url,
      // Closed: anything but "restaurant" (unknown value) is hidden from restricted viewers.
      audience: item.audience === "restaurant" ? "restaurant" : "all_day",
    })),
    // Safe default: places of the restaurant items only (see invitationForGuest).
    locations: placesOf(agenda.data.filter((item) => item.audience === "restaurant")),
    menus: menus.map(({ id, name, dishes }) => ({ id, name, dishes })),
    seating_enabled: seatingEnabled,
    venue_name: venue?.name ?? "",
    venue_logo_url: branding.logoUrl,
    room_names: roomNames,
    template_id: invitation.template_id,
    message: invitation.message,
    font_id: invitation.font_id,
    palette_id: invitation.palette_id,
    photo_path: invitation.photo_path,
  };
}
