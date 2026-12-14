import type { SupabaseClient } from "@supabase/supabase-js";
import { resolveSupabaseClient } from "@/lib/supabase/resolve-client";
import { IMAGE_SNIFF_BYTES, sniffImageType } from "@/lib/image-type";
import { normalizeBrandColor } from "@/lib/venue/brand-palette";

export async function getVenueName(
  venueId: string,
  client: SupabaseClient = resolveSupabaseClient()
): Promise<string> {
  const { data, error } = await client.from("venues").select("name").eq("id", venueId).single();
  if (error) throw error;
  return data.name;
}

// The writes below run server-side in /api/venue/settings (owner-only,
// spec D4) with a service-role client — staff have no UPDATE on venues
// since 0107 — so each one is scoped by its explicit venueId.

export async function updateVenueName(
  venueId: string,
  name: string,
  client: SupabaseClient = resolveSupabaseClient()
): Promise<void> {
  const { data, error } = await client
    .from("venues")
    .update({ name })
    .eq("id", venueId)
    .select("id");
  if (error) throw error;
  if (!data || data.length === 0) {
    throw new Error("Името не е зачувано. Обидете се повторно.");
  }
}

// ---------------------------------------------------------------------------
// Profile (0074): address, phone, logo. The logo sits in the public
// event-showcase-photos bucket under the venue's folder.

export interface VenueProfile {
  name: string;
  address: string | null;
  phone: string | null;
  /** 0215: optional, shown to the couple on the "Благодарност" screen. */
  contact_email: string | null;
  website: string | null;
  logo_path: string | null;
}

export const LOGO_BUCKET = "event-showcase-photos";
export const LOGO_MAX_BYTES = 5 * 1024 * 1024;
export const LOGO_TYPE_ERROR = "Дозволени се PNG, JPG, WEBP до 5 MB.";
/** The logo formats (by sniffed type) and their content types. */
export const LOGO_TYPES: Record<string, string> = { png: "image/png", jpg: "image/jpeg", webp: "image/webp" };

export async function getVenueProfile(
  venueId: string,
  client: SupabaseClient = resolveSupabaseClient()
): Promise<VenueProfile> {
  const { data, error } = await client.from("venues").select("name, address, phone, contact_email, website, logo_path").eq("id", venueId).single();
  if (error) throw error;
  return data as VenueProfile;
}

export function venueLogoUrl(client: SupabaseClient, logoPath: string | null): string | null {
  if (!logoPath) return null;
  return client.storage.from(LOGO_BUCKET).getPublicUrl(logoPath).data.publicUrl;
}

/** Project C: the watermark every live seating view (not just printing) now carries. */
export async function getVenueLogoUrl(venueId: string, client: SupabaseClient = resolveSupabaseClient()): Promise<string | null> {
  const { data, error } = await client.from("venues").select("logo_path").eq("id", venueId).maybeSingle();
  if (error) throw error;
  return venueLogoUrl(client, data?.logo_path ?? null);
}

export const VENUE_PHONE_ERROR = "Внесете важечки телефонски број.";

/** Digits with the usual separators, e.g. "+389 70 123 456" or "(02) 3123-456". */
export function isPhoneNumber(value: string): boolean {
  return /^\+?[\d\s()\/-]{6,24}$/.test(value) && value.replace(/\D/g, "").length >= 6;
}

export const VENUE_EMAIL_ERROR = "Внесете важечка е-пошта.";
export const VENUE_WEBSITE_ERROR = "Веб-адресата мора да почнува со https:// (на пр. https://primer.mk).";

/** 0215: the venue's optional contact e-mail — same shape the database accepts. */
export function isVenueEmail(value: string): boolean {
  // No ? # % & so the address can never smuggle a subject/body into the couple's mailto: link.
  return value.length <= 254 && /^[^\s@?#%&]+@[^\s@?#%&]+\.[^\s@?#%&]+$/.test(value);
}

/** 0215: the venue's optional website — an https:// address with a real host. */
export function isVenueWebsite(value: string): boolean {
  // A literal "https://" first: new URL() would quietly repair "https:primer.mk", which the database refuses.
  if (value.length > 300 || /\s/.test(value) || !/^https:\/\/[^\s/]+\.[^\s/]+/.test(value)) return false;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && url.hostname.includes(".") && !url.hostname.startsWith(".") && !url.hostname.endsWith(".");
  } catch {
    return false;
  }
}

/** The first problem with the profile's phone, e-mail and website, as the user-facing message; null when all are fine (or empty). */
export function venueProfileError(input: { phone?: string | null; contactEmail?: string | null; website?: string | null }): string | null {
  const phone = input.phone?.trim();
  const email = input.contactEmail?.trim();
  const website = input.website?.trim();
  if (phone && !isPhoneNumber(phone)) return VENUE_PHONE_ERROR;
  if (email && !isVenueEmail(email)) return VENUE_EMAIL_ERROR;
  if (website && !isVenueWebsite(website)) return VENUE_WEBSITE_ERROR;
  return null;
}

export async function updateVenueProfile(
  venueId: string,
  input: { address: string | null; phone: string | null; contactEmail?: string | null; website?: string | null },
  client: SupabaseClient = resolveSupabaseClient()
): Promise<void> {
  const problem = venueProfileError(input);
  if (problem) throw new Error(problem);
  // A field left out keeps its stored value; an empty one clears it.
  const patch: Record<string, string | null> = { address: input.address?.trim() || null, phone: input.phone?.trim() || null };
  if (input.contactEmail !== undefined) patch.contact_email = input.contactEmail?.trim() || null;
  if (input.website !== undefined) patch.website = input.website?.trim() || null;
  const { data, error } = await client
    .from("venues")
    .update(patch)
    .eq("id", venueId)
    .select("id");
  if (error) throw error;
  if (!data || data.length === 0) throw new Error("Профилот не е зачуван. Обидете се повторно.");
}

function readHead(file: Blob): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(new Uint8Array(reader.result as ArrayBuffer));
    reader.onerror = () => reject(reader.error);
    reader.readAsArrayBuffer(file.slice(0, IMAGE_SNIFF_BYTES));
  });
}

/** The logo's file extension, judged by its bytes (not its name); throws the user-facing message otherwise. */
export async function checkLogoFile(file: File): Promise<string> {
  if (file.size > LOGO_MAX_BYTES) throw new Error(LOGO_TYPE_ERROR);
  const ext = sniffImageType(await readHead(file));
  if (!ext || !(ext in LOGO_TYPES)) throw new Error(LOGO_TYPE_ERROR);
  return ext;
}

/** Points the venue at a logo (or none). Throws when no row changed — e.g. RLS refused — instead of reporting success. */
export async function setVenueLogoPath(
  venueId: string,
  logoPath: string | null,
  client: SupabaseClient = resolveSupabaseClient()
): Promise<void> {
  const { data, error } = await client.from("venues").update({ logo_path: logoPath }).eq("id", venueId).select("id");
  if (error) throw error;
  if (!data || data.length === 0) throw new Error("Логото не е зачувано. Обидете се повторно.");
}

export async function removeVenueLogo(venueId: string, client: SupabaseClient = resolveSupabaseClient()): Promise<void> {
  await setVenueLogoPath(venueId, null, client);
}

export const BRAND_COLOR_ERROR = "Изберете боја во облик #rrggbb.";

/**
 * Sets (or with null, clears) the venue's accent colour (0087). Stored
 * normalised; whether it is shown depends on the venue's plan
 * (`venue_branding`), which the pages check when they read it.
 */
export async function updateVenueBrandColor(
  venueId: string,
  color: string | null,
  client: SupabaseClient = resolveSupabaseClient()
): Promise<void> {
  const value = color === null ? null : normalizeBrandColor(color);
  if (color !== null && value === null) throw new Error(BRAND_COLOR_ERROR);
  const { data, error } = await client.from("venues").update({ brand_color: value }).eq("id", venueId).select("id");
  if (error) throw error;
  if (!data || data.length === 0) throw new Error("Локалот не е пронајден.");
}

/** Project A §4: the owner-level switch — false always wins over a per-event override. */
export async function updateVenueCoupleSeatingSelfEdit(
  venueId: string,
  enabled: boolean,
  client: SupabaseClient = resolveSupabaseClient()
): Promise<void> {
  const { data, error } = await client.from("venues").update({ couple_seating_self_edit_enabled: enabled }).eq("id", venueId).select("id");
  if (error) throw error;
  if (!data || data.length === 0) throw new Error("Локалот не е пронајден.");
}


/** 0180: the venue-wide guest answer deadline, in days before the event. */
export async function updateVenueRsvpDeadlineDays(
  venueId: string,
  days: number,
  client: SupabaseClient = resolveSupabaseClient()
): Promise<void> {
  const { data, error } = await client.from("venues").update({ rsvp_deadline_days: days }).eq("id", venueId).select("id");
  if (error) throw error;
  if (!data || data.length === 0) throw new Error("Локалот не е пронајден.");
}
