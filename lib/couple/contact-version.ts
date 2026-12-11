// lib/couple/contact-version.ts
import "server-only";
import { createServiceRoleClient } from "@/lib/supabase/service-role";
import { StaleError, isStale } from "@/lib/api/stale";

// "Someone else changed this" for the couple's contact details and guest-count
// estimate. Migration 0225 keeps events.contact_updated_at / guest_count_updated_at
// moving (trigger, whoever writes). The write RPCs take no version, so the check
// is read-then-write: a change landing in the few milliseconds between our read
// and the RPC is not caught (accepted, last write wins as before).

export interface ContactVersion {
  contact_email: string | null;
  contact_email_2: string | null;
  contact_phone: string | null;
  updated_at: string | null;
}

export interface GuestCountVersion {
  guest_count_estimate: number | null;
  updated_at: string | null;
}

export async function readContactVersion(eventId: string): Promise<ContactVersion> {
  const client = createServiceRoleClient();
  const { data, error } = await client
    .from("events")
    .select("contact_email, contact_email_2, contact_phone, contact_updated_at")
    .eq("id", eventId)
    .single();
  if (error) throw error;
  const { contact_updated_at, ...values } = data as ContactVersion & { contact_updated_at: string | null };
  return { ...values, updated_at: contact_updated_at };
}

export async function readGuestCountVersion(eventId: string): Promise<GuestCountVersion> {
  const client = createServiceRoleClient();
  const { data, error } = await client.from("events").select("guest_count_estimate, guest_count_updated_at").eq("id", eventId).single();
  if (error) throw error;
  const { guest_count_updated_at, guest_count_estimate } = data as { guest_count_estimate: number | null; guest_count_updated_at: string | null };
  return { guest_count_estimate, updated_at: guest_count_updated_at };
}

/** Throws StaleError (with the current values) when the details moved on since `loaded`. */
export async function assertContactFresh(eventId: string, loaded?: string | null): Promise<void> {
  if (!loaded) return;
  const current = await readContactVersion(eventId);
  if (isStale(loaded, current.updated_at)) throw new StaleError(current);
}

/** Throws StaleError (with the current estimate) when the estimate moved on since `loaded`. */
export async function assertGuestCountFresh(eventId: string, loaded?: string | null): Promise<void> {
  if (!loaded) return;
  const current = await readGuestCountVersion(eventId);
  if (isStale(loaded, current.updated_at)) throw new StaleError(current);
}
