import type { SupabaseClient } from "@supabase/supabase-js";
import { resolveSupabaseClient } from "@/lib/supabase/resolve-client";
import { parseCoupleContacts } from "@/lib/venue/event-contacts";
import { credentialsError } from "@/lib/venue/credentials";
import { errorFields, log } from "@/lib/log";
import { normalizeEventTypeLabel } from "@/lib/venue/event-display";
import { spaceConflictError } from "@/lib/venue/space";
import { assertMenusAllowed } from "@/lib/venue/event-update";
import type { CreateEventInput, NewEventOrganizer } from "@/lib/venue/event-types";

const ORGANIZERS_REQUIRED_ERROR = "Додадете организатор.";
const SHARED_LOGIN_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789-_";

/** A 24-character random password for the throwaway shared login; never returned, never logged. */
function throwawaySharedPassword(): string {
  const bytes = new Uint8Array(24);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => SHARED_LOGIN_ALPHABET[b % SHARED_LOGIN_ALPHABET.length]).join("");
}

/** Validates the organizers before anything is written (the plain Error is shown to the user). */
export async function validateNewEventOrganizers(organizers: NewEventOrganizer[]): Promise<NewEventOrganizer[]> {
  if (organizers.length < 1) throw new Error(ORGANIZERS_REQUIRED_ERROR);
  if (organizers.length > 2) throw new Error("Најмногу двајца организатори по настан.");
  // Loaded on first use. lib/api/schemas does not import this module (checked: no path back here), so a static import would not be a cycle either.
  const { organizerCreateBody } = await import("@/lib/api/schemas");
  const parsed: NewEventOrganizer[] = [];
  for (const organizer of organizers) {
    const result = organizerCreateBody.safeParse(organizer);
    if (!result.success) throw new Error(result.error.issues[0]?.message ?? "Организаторите не можеа да се зачуваат. Обидете се повторно.");
    parsed.push({ ...result.data, party: result.data.party || null });
  }
  if (parsed.length === 2) {
    if (parsed[0].username.toLowerCase() === parsed[1].username.toLowerCase()) throw new Error("Двајцата организатори мора да имаат различно корисничко име.");
    if (parsed[0].party && parsed[0].party === parsed[1].party) throw new Error("Оваа улога е веќе зафатена.");
  }
  return parsed;
}

export async function createEvent(input: CreateEventInput, client: SupabaseClient = resolveSupabaseClient()): Promise<{ id: string }> {
  const contacts = parseCoupleContacts(input.contacts);
  if (!contacts.ok) throw new Error(contacts.error);
  const supabase = client;
  const organizers = input.organizers ? await validateNewEventOrganizers(input.organizers) : null;
  if (!organizers && !input.credentials) throw new Error(ORGANIZERS_REQUIRED_ERROR);

  if (input.room_ids.length > 0) {
    const { data: rooms, error: roomsCheckError } = await supabase
      .from("rooms")
      .select("id")
      .eq("venue_id", input.venue_id)
      .in("id", input.room_ids);
    if (roomsCheckError) throw roomsCheckError;
    if ((rooms ?? []).length !== input.room_ids.length) {
      throw new Error("Една или повеќе сали не припаѓаат на овој локал.");
    }
  }

  await assertMenusAllowed(supabase, input.venue_id, input.menu_template_ids, null);

  // create_event_full (0112) does the event row, its rooms and the couple's
  // login as one Postgres function — one implicit transaction, so a failure
  // partway (e.g. the credentials insert) rolls back everything else the
  // function did instead of needing JS-level compensating cleanup that
  // could itself fail independently (final review finding).
  const { data: eventId, error } = await supabase.rpc("create_event_full", {
    p_venue_id: input.venue_id,
    p_couple_names: input.couple_names,
    p_event_date: input.event_date,
    p_start_time: input.start_time ?? null,
    p_end_time: input.end_time ?? null,
    p_event_type: input.event_type ?? "other",
    p_status: input.status ?? "preparation",
    p_guest_count_estimate: input.guest_count_estimate ?? null,
    p_room_ids: input.room_ids,
    p_contact_email: contacts.data.contact_email,
    p_contact_email_2: contacts.data.contact_email_2,
    p_contact_phone: contacts.data.contact_phone,
    p_total_price: input.total_price ?? null,
    p_deposit_paid: input.deposit_paid ?? null,
    p_username: organizers ? `shared-${crypto.randomUUID()}` : input.credentials!.username,
    p_password: organizers ? throwawaySharedPassword() : input.credentials!.password,
    p_menu_template_ids: input.menu_template_ids,
    p_manager_name: input.managerName ?? null,
    p_seating_mode: input.seating_mode ?? "full",
    p_room_layouts: input.room_layouts ?? null,
  });
  // The couple's login is created inside create_event_full (0112): a taken
  // username must still say so, not "the event could not be saved". No
  // space in the hall (0186) says what is in the way.
  if (error) throw spaceConflictError(error) ?? credentialsError(error);

  // 0148: a plain column, so a follow-up update rather than another
  // create_event_full parameter (same as updateEvent's self-edit switch).
  // The event already exists by now: a failed label write is logged, not
  // thrown, so the manager isn't told to retry and create a duplicate.
  const typeLabel = normalizeEventTypeLabel(input.event_type, input.event_type_label);
  if (typeLabel) {
    const { error: labelError } = await supabase.from("events").update({ event_type_label: typeLabel }).eq("id", eventId as string);
    if (labelError) log("error", "event_type_label update failed", { eventId, ...errorFields(labelError) });
  }
  // 0182: the per-guest price, same follow-up pattern (logged, not thrown).
  if (input.price_per_guest !== undefined && input.price_per_guest !== null) {
    const { error: priceError } = await supabase
      .from("events")
      .update({ price_per_guest: input.price_per_guest, contracted_guests: input.contracted_guests ?? null })
      .eq("id", eventId as string);
    if (priceError) log("error", "price_per_guest update failed", { eventId, ...errorFields(priceError) });
  }
  return { id: eventId as string };
}
