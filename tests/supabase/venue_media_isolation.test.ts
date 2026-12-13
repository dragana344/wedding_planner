import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

// The venue must never read the couple's greetings or the guests' album: a
// signed-in venue manager (the `authenticated` role) is refused by table
// grants, and cannot list or fetch the private event-media bucket's files.
// Written to the pattern of 0004_rls.test.ts / event_media.test.ts; the
// service-role-only classification itself is in rls_guard.test.ts.

const url = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const admin = createClient(url, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false } });
const email = "media-isolation-staff@test.local";
const password = "test-password-123";
let venueId: string;
let eventId: string;
let userId: string;
let staff: SupabaseClient;
const storagePath = () => `${eventId}/photos/isolation-check.jpg`;

beforeAll(async () => {
  const { data: venue } = await admin.from("venues").insert({ name: "Media isolation venue" }).select().single();
  venueId = venue!.id;
  const { data: user } = await admin.auth.admin.createUser({ email, password, email_confirm: true });
  userId = user!.user!.id;
  await admin.from("venue_staff").insert({ user_id: userId, venue_id: venueId });
  const { data: event, error } = await admin
    .from("events")
    .insert({ venue_id: venueId, couple_names: "M & M", event_date: "2099-01-01" })
    .select()
    .single();
  if (error) throw error;
  eventId = event!.id;
  // The rows and the file exist (the service role sees them), so "refused" below is not just "empty".
  const greeting = await admin.from("event_greetings").insert({ event_id: eventId, first_name: "Ана", last_name: "Петрова", message: "Честито!" });
  expect(greeting.error).toBeNull();
  const upload = await admin.storage
    .from("event-media")
    .upload(storagePath(), new Blob([Uint8Array.from([0xff, 0xd8, 0xff])], { type: "image/jpeg" }), { contentType: "image/jpeg" });
  expect(upload.error).toBeNull();
  staff = createClient(url, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, { auth: { persistSession: false } });
  await staff.auth.signInWithPassword({ email, password });
});

afterAll(async () => {
  await admin.storage.from("event-media").remove([storagePath()]);
  await admin.from("event_greetings").delete().eq("event_id", eventId);
  await admin.from("events").delete().eq("id", eventId);
  await admin.auth.admin.deleteUser(userId);
  await admin.from("venues").delete().eq("id", venueId);
});

describe("venue staff cannot reach greetings or the album", () => {
  it("is refused every media table", async () => {
    for (const table of ["event_greetings", "event_photos", "event_albums"]) {
      const { data, error } = await staff.from(table).select("*").eq("event_id", eventId);
      expect(error, table).not.toBeNull();
      expect(data ?? [], table).toEqual([]);
    }
  });

  it("cannot list or download files from the private media bucket", async () => {
    const { data: listed } = await staff.storage.from("event-media").list(`${eventId}/photos`);
    expect(listed ?? []).toEqual([]);
    const { data: file, error } = await staff.storage.from("event-media").download(storagePath());
    expect(file).toBeNull();
    expect(error).not.toBeNull();
  });
});
