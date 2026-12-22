import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { Client } from "pg";

// SEC-019 (update must check the destination folder) and SEC-020 (no
// anonymous listing of the public buckets; public URLs still load).

const url = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const admin = createClient(url, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false } });
const anon = createClient(url, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, { auth: { persistSession: false } });

const email = "storage-policies@test.local";
const password = "test-password-123";
let userId: string;
let venueA: string;
let venueB: string;
let staff: SupabaseClient;
/** Read from the database, so a new public bucket is tested too. */
let publicBuckets: string[] = [];

const png = () => new Blob([Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])], { type: "image/png" });

beforeAll(async () => {
  const { data: a } = await admin.from("venues").insert({ name: "Storage Venue A" }).select("id").single();
  const { data: b } = await admin.from("venues").insert({ name: "Storage Venue B" }).select("id").single();
  venueA = a!.id;
  venueB = b!.id;
  const { data: user, error } = await admin.auth.admin.createUser({ email, password, email_confirm: true });
  if (error) throw error;
  userId = user.user.id;
  await admin.from("venue_staff").insert({ user_id: userId, venue_id: venueA });

  staff = createClient(url, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, { auth: { persistSession: false } });
  const { error: signInError } = await staff.auth.signInWithPassword({ email, password });
  if (signInError) throw signInError;

  const { data: buckets, error: bucketsError } = await admin.storage.listBuckets();
  if (bucketsError) throw bucketsError;
  publicBuckets = buckets.filter((b) => b.public).map((b) => b.id).sort();
});

afterAll(async () => {
  for (const bucket of publicBuckets) {
    for (const folder of [venueA, venueB]) {
      const { data } = await admin.storage.from(bucket).list(folder);
      if (data?.length) await admin.storage.from(bucket).remove(data.map((f) => `${folder}/${f.name}`));
    }
  }
  await admin.auth.admin.deleteUser(userId);
  await admin.from("venues").delete().in("id", [venueA, venueB]);
});

describe("menu photo writes (SEC-019, 0237)", () => {
  // Since 0237 a dish photo goes through the manager route, which checks the
  // file (menu_photo_route.test.ts): the browser has no write of its own.
  it("refuses staff an upload, a replacement, a move and a removal in their own folder", async () => {
    const path = `${venueA}/dish.png`;
    expect((await admin.storage.from("menu-item-photos").upload(path, png(), { upsert: true })).error).toBeNull();
    expect((await staff.storage.from("menu-item-photos").upload(`${venueA}/new.png`, png())).error).not.toBeNull();
    expect((await staff.storage.from("menu-item-photos").upload(path, png(), { upsert: true })).error).not.toBeNull();
    expect((await staff.storage.from("menu-item-photos").move(path, `${venueA}/moved.png`)).error).not.toBeNull();
    await staff.storage.from("menu-item-photos").remove([path]);
    const { data } = await admin.storage.from("menu-item-photos").list(venueA);
    expect(data!.map((f) => f.name)).toEqual(["dish.png"]);
  });

  it("refuses the rename at the policy level, not only in the Storage API", async () => {
    const from = `${venueA}/policy-probe.png`;
    expect((await admin.storage.from("menu-item-photos").upload(from, png())).error).toBeNull();
    const db = new Client({ connectionString: process.env.SUPABASE_DB_URL });
    await db.connect();
    try {
      await db.query("begin");
      await db.query("set local role authenticated");
      await db.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub: userId, role: "authenticated" })]);
      const { rowCount } = await db.query("update storage.objects set name = $1 where bucket_id = 'menu-item-photos' and name = $2", [`${venueB}/planted.png`, from]);
      expect(rowCount).toBe(0);
    } finally {
      await db.query("rollback");
      await db.end();
    }
  });

  it("refuses uploading straight into another venue's folder", async () => {
    const { error } = await staff.storage.from("menu-item-photos").upload(`${venueB}/x.png`, png());
    expect(error).not.toBeNull();
  });
});

describe("no anonymous listing (SEC-020)", () => {
  beforeAll(async () => {
    for (const bucket of publicBuckets) {
      const { error } = await admin.storage.from(bucket).upload(`${venueA}/listed.png`, png(), { upsert: true });
      expect(error, bucket).toBeNull();
    }
  });

  it("knows every public bucket", () => {
    expect(publicBuckets).toEqual(["event-showcase-photos", "invitation-photos", "menu-item-photos", "vendor-partner-photos"]);
  });

  it("returns nothing when anon lists a public bucket", async () => {
    for (const bucket of publicBuckets) {
      const root = await anon.storage.from(bucket).list();
      const folder = await anon.storage.from(bucket).list(venueA);
      expect(root.data ?? [], bucket).toEqual([]);
      expect(folder.data ?? [], bucket).toEqual([]);
    }
  });

  it("still serves the public URL of a photo", async () => {
    for (const bucket of publicBuckets) {
      const { data } = anon.storage.from(bucket).getPublicUrl(`${venueA}/listed.png`);
      const res = await fetch(data.publicUrl);
      expect(res.status, bucket).toBe(200);
    }
  });

  it("still lets staff list their own venue's folder", async () => {
    const { data, error } = await staff.storage.from("menu-item-photos").list(venueA);
    expect(error).toBeNull();
    expect(data!.map((f) => f.name)).toContain("listed.png");
  });
});
