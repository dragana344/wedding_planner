import "server-only";
import { createServiceRoleClient } from "@/lib/supabase/service-role";
import { MAX_LIST_ROWS, checkListBound } from "@/lib/list-bound";
import { StaleError } from "@/lib/api/stale";

export interface Note {
  id: string;
  event_id: string;
  title: string | null;
  content: string;
  created_at: string;
  updated_at: string;
}

export interface NoteInput {
  title: string | null;
  content: string;
}

const COLUMNS = "id, event_id, title, content, created_at, updated_at";

export async function listNotes(eventId: string): Promise<Note[]> {
  const client = createServiceRoleClient();
  const { data, error } = await client
    .from("event_notes")
    .select(COLUMNS)
    .eq("event_id", eventId)
    .order("updated_at", { ascending: false })
    .limit(MAX_LIST_ROWS);
  if (error) throw error;
  return checkListBound(data, "event_notes");
}

export async function createNote(eventId: string, input: NoteInput): Promise<Note> {
  const client = createServiceRoleClient();
  const { data, error } = await client
    .from("event_notes")
    .insert({ event_id: eventId, ...input })
    .select(COLUMNS)
    .single();
  if (error) throw error;
  return data;
}

export const NOTE_GONE_ERROR = "Белешката повеќе не постои.";

/**
 * Saves the note. The database moves `updated_at` itself (0202).
 * `loadedUpdatedAt` is the `updated_at` the editor loaded: the save lands
 * only on that version (checked in the same statement), otherwise a
 * StaleError carries the note as it is now.
 */
export async function updateNote(eventId: string, noteId: string, input: NoteInput, loadedUpdatedAt?: string | null): Promise<Note> {
  const client = createServiceRoleClient();
  let query = client.from("event_notes").update(input).eq("id", noteId).eq("event_id", eventId);
  if (loadedUpdatedAt) query = query.eq("updated_at", loadedUpdatedAt);
  const { data, error } = await query.select(COLUMNS).maybeSingle();
  if (error) throw error;
  if (data) return data;
  const { data: current, error: currentError } = await client.from("event_notes").select(COLUMNS).eq("id", noteId).eq("event_id", eventId).maybeSingle();
  if (currentError) throw currentError;
  if (!current) throw new Error(NOTE_GONE_ERROR);
  throw new StaleError(current);
}

/**
 * Deletes the note. With `loadedUpdatedAt` only that version goes: a note
 * someone changed since is kept and comes back in a StaleError. One that is
 * already gone is fine.
 */
export async function deleteNote(eventId: string, noteId: string, loadedUpdatedAt?: string | null): Promise<void> {
  const client = createServiceRoleClient();
  let query = client.from("event_notes").delete().eq("id", noteId).eq("event_id", eventId);
  if (loadedUpdatedAt) query = query.eq("updated_at", loadedUpdatedAt);
  const { data, error } = await query.select("id");
  if (error) throw error;
  if (!loadedUpdatedAt || data.length > 0) return;
  const { data: current, error: currentError } = await client.from("event_notes").select(COLUMNS).eq("id", noteId).eq("event_id", eventId).maybeSingle();
  if (currentError) throw currentError;
  if (current) throw new StaleError(current);
}

// Pure display helper, kept in its own module so client components can use it
// without pulling this service-role module into the browser bundle.
export { deriveNoteDisplay } from "./note-display";
