import "server-only";
import { requireAdmin } from "@/lib/admin/guard";
import { createServiceRoleClient } from "@/lib/supabase/service-role";
import { storageTotal, type StorageRow } from "@/lib/admin/inspect";

// Storage a venue takes up (the admin venue page's "Простор" panel): its
// events' album photos and videos, greeting videos and invitation photos,
// the agenda items' photos (0214) and the venue's own files — logo, event showcase photos, menu item photos
// and unconfirmed uploads still waiting in pending/ folders (0208). The bytes
// come summed per event from 0207's admin_venue_storage (the same counting
// as event_media_usage, which the couple's storage meter uses) and per kind
// from 0208's admin_venue_storage_extra, so no file, name or path of a
// guest's upload ever reaches admin code.

export type StorageKind = { bytes: number; count: number };
/** The venue's own files and leftovers (0208), outside any one event's numbers. */
export type VenueOwnStorage = { logo: StorageKind; showcase: StorageKind; menu: StorageKind; pending: StorageKind };
export type VenueStorage = {
  totalBytes: number;
  photos: StorageKind;
  videos: StorageKind;
  greetings: StorageKind;
  invitations: StorageKind;
  /** 0214: the agenda items' photos (private event-media bucket, <event>/agenda/). */
  agendaPhotos: StorageKind;
  venue: VenueOwnStorage;
  /** Events holding anything, most storage first (at most `top`). */
  topEvents: { eventId: string; date: string; coupleNames: string; bytes: number; files: number }[];
  /** How many events hold anything at all. */
  eventsWithFiles: number;
};
export type VenueStorageExtraRow = { kind: string; bytes: number | string; files: number | string };

export const STORAGE_TOP_EVENTS = 10;

export async function getVenueStorage(venueId: string, top: number = STORAGE_TOP_EVENTS): Promise<VenueStorage> {
  await requireAdmin();
  const [events, extra] = await Promise.all([
    createServiceRoleClient().rpc("admin_venue_storage", { p_venue_id: venueId }),
    createServiceRoleClient().rpc("admin_venue_storage_extra", { p_venue_id: venueId }),
  ]);
  if (events.error) throw events.error;
  if (extra.error) throw extra.error;
  return summarizeStorage((events.data ?? []) as StorageRow[], top, (extra.data ?? []) as VenueStorageExtraRow[]);
}

/**
 * Each listed venue's total (the admin venue list), in one call. A venue
 * that is missing from the answer holds nothing.
 */
export async function getVenuesStorageTotals(venueIds: string[]): Promise<Map<string, number>> {
  await requireAdmin();
  if (venueIds.length === 0) return new Map();
  const { data, error } = await createServiceRoleClient().rpc("admin_venues_storage_totals", { p_venue_ids: venueIds });
  if (error) throw error;
  return new Map(((data ?? []) as { venue_id: string; bytes: number | string }[]).map((r) => [r.venue_id, Number(r.bytes)]));
}

/** Pure: totals per kind and the heaviest events (exported for the unit test). */
export function summarizeStorage(rows: StorageRow[], top: number = STORAGE_TOP_EVENTS, extra: VenueStorageExtraRow[] = []): VenueStorage {
  const kind = (bytes: keyof StorageRow, count: keyof StorageRow): StorageKind => ({
    bytes: rows.reduce((s, r) => s + Number(r[bytes]), 0),
    count: rows.reduce((s, r) => s + Number(r[count]), 0),
  });
  const own = (name: keyof VenueOwnStorage | "agenda"): StorageKind => {
    const row = extra.find((x) => x.kind === name);
    return { bytes: Number(row?.bytes ?? 0), count: Number(row?.files ?? 0) };
  };
  const agendaPhotos = own("agenda");
  const venue: VenueOwnStorage = { logo: own("logo"), showcase: own("showcase"), menu: own("menu"), pending: own("pending") };
  const withFiles = rows
    .map((r) => ({
      eventId: r.event_id,
      date: r.event_date,
      coupleNames: r.couple_names,
      bytes: storageTotal(r),
      files: Number(r.photo_count) + Number(r.video_count) + Number(r.greeting_count) + Number(r.invitation_count),
    }))
    .filter((e) => e.files > 0);
  return {
    totalBytes: rows.reduce((s, r) => s + storageTotal(r), 0) + Object.values(venue).reduce((s, k) => s + k.bytes, 0) + agendaPhotos.bytes,
    photos: kind("photo_bytes", "photo_count"),
    videos: kind("video_bytes", "video_count"),
    greetings: kind("greeting_bytes", "greeting_count"),
    invitations: kind("invitation_bytes", "invitation_count"),
    agendaPhotos,
    venue,
    topEvents: withFiles.sort((a, b) => b.bytes - a.bytes || b.date.localeCompare(a.date)).slice(0, top),
    eventsWithFiles: withFiles.length,
  };
}
