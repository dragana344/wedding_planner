import { describe, it, expect, afterAll } from "vitest";
import { createClient } from "@supabase/supabase-js";
import { vendorPartnerActionCore as core, vendorPartnerSchemas as schemas } from "@/lib/admin/vendor-partners-actions-core";

// Admin-curated vendor/partner directory (0142), through vendorPartnerActionCore
// directly — same pattern as tests/supabase/admin_pricing_actions.test.ts.

const admin = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false } });
const anon = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, { auth: { persistSession: false } });
const ctx = { adminUserId: "00000000-0000-4000-8000-00000000ad06", requestId: null };
const createdIds: string[] = [];
const JPG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);
const filesOf = async (vendorId: string) => ((await admin.storage.from("vendor-partner-photos").list(vendorId)).data ?? []).map((f) => `${vendorId}/${f.name}`);

const baseInput = {
  category: "catering" as const,
  name: "Кетеринг Тест",
  city: "Битола",
  shortDescription: "Кетеринг за секаков настан",
  fullDescription: null,
  phone: null,
  viberPhone: null,
  whatsappPhone: null,
  websiteUrl: null,
  instagramUrl: null,
  facebookUrl: null,
  isFeatured: false,
};

afterAll(async () => {
  if (createdIds.length) await admin.from("vendor_partners").delete().in("id", createdIds);
});

describe("vendor-partners admin actions (0142)", () => {
  it("creates, updates, and deletes a vendor", async () => {
    const created = await core.create(baseInput, ctx);
    createdIds.push(created.data.id);
    expect(created.audit?.action).toBe("admin_vendor_partner_created");

    const updated = await core.update({ ...baseInput, vendorId: created.data.id, name: "Кетеринг Тест 2" }, ctx);
    expect(updated.audit?.action).toBe("admin_vendor_partner_updated");
    const { data: row } = await admin.from("vendor_partners").select("name").eq("id", created.data.id).single();
    expect(row!.name).toBe("Кетеринг Тест 2");

    await core.remove({ vendorId: created.data.id }, ctx);
    const { data: gone } = await admin.from("vendor_partners").select("id").eq("id", created.data.id);
    expect(gone).toEqual([]);
    await expect(core.remove({ vendorId: created.data.id }, ctx)).rejects.toThrow("Соработникот не постои.");
  });

  it("removes every photo from storage when a vendor is deleted", async () => {
    const created = await core.create(baseInput, ctx);
    const vendorId = created.data.id as string;
    const file = new File([JPG], "cover.jpg", { type: "image/jpeg" });
    await core.uploadPhoto({ vendorId, purpose: "cover", file }, ctx);

    await core.remove({ vendorId }, ctx);

    const { data: exists } = await admin.storage.from("vendor-partner-photos").list(vendorId);
    expect(exists ?? []).toHaveLength(0);
  });

  it("appends a gallery photo without disturbing earlier ones, and removes one by path", async () => {
    const created = await core.create(baseInput, ctx);
    createdIds.push(created.data.id);
    const vendorId = created.data.id as string;
    const file1 = new File([JPG], "a.jpg", { type: "image/jpeg" });
    const file2 = new File([JPG], "b.jpg", { type: "image/jpeg" });
    const first = await core.uploadPhoto({ vendorId, purpose: "gallery", file: file1 }, ctx);
    const second = await core.uploadPhoto({ vendorId, purpose: "gallery", file: file2 }, ctx);

    const { data: afterTwo } = await admin.from("vendor_partners").select("gallery_photo_paths").eq("id", vendorId).single();
    expect(afterTwo!.gallery_photo_paths).toEqual([first.data.path, second.data.path]);

    await core.removeGalleryPhoto({ vendorId, path: first.data.path as string }, ctx);
    const { data: afterRemove } = await admin.from("vendor_partners").select("gallery_photo_paths").eq("id", vendorId).single();
    expect(afterRemove!.gallery_photo_paths).toEqual([second.data.path]);
  });

  // T0.7
  it("takes only real photos up to 4 MB, whatever the file calls itself", async () => {
    const vendorId = (await core.create(baseInput, ctx)).data.id as string;
    createdIds.push(vendorId);
    const html = new File(["<script>alert(1)</script>"], "photo.jpg", { type: "image/jpeg" });
    await expect(core.uploadPhoto({ vendorId, purpose: "cover", file: html }, ctx)).rejects.toThrow("Изберете фотографија");
    const big = new File([JPG, new Uint8Array(4 * 1024 * 1024)], "big.jpg", { type: "image/jpeg" });
    await expect(core.uploadPhoto({ vendorId, purpose: "cover", file: big }, ctx)).rejects.toThrow("поголема од 4 MB");
    expect(await filesOf(vendorId)).toEqual([]);

    const renamed = await core.uploadPhoto({ vendorId, purpose: "cover", file: new File([JPG], "photo.html", { type: "text/html" }) }, ctx);
    expect(renamed.data.path).toMatch(new RegExp(`^${vendorId}/cover-[0-9a-f-]+\\.jpg$`));
  });

  it("a new cover replaces the old file", async () => {
    const vendorId = (await core.create(baseInput, ctx)).data.id as string;
    createdIds.push(vendorId);
    const photo = () => new File([JPG], "c.jpg", { type: "image/jpeg" });
    await core.uploadPhoto({ vendorId, purpose: "cover", file: photo() }, ctx);
    const second = await core.uploadPhoto({ vendorId, purpose: "cover", file: photo() }, ctx);
    expect(await filesOf(vendorId)).toEqual([second.data.path]);
  });

  it("removes only a photo from this partner's own gallery", async () => {
    const mine = (await core.create(baseInput, ctx)).data.id as string;
    const other = (await core.create(baseInput, ctx)).data.id as string;
    createdIds.push(mine, other);
    const photo = () => new File([JPG], "g.jpg", { type: "image/jpeg" });
    const theirs = (await core.uploadPhoto({ vendorId: other, purpose: "gallery", file: photo() }, ctx)).data.path as string;
    const cover = (await core.uploadPhoto({ vendorId: mine, purpose: "cover", file: photo() }, ctx)).data.path as string;
    for (const path of [theirs, cover, `${mine}/../${theirs}`]) {
      await expect(core.removeGalleryPhoto({ vendorId: mine, path }, ctx), path).rejects.toThrow("Фотографијата не постои.");
    }
    expect(await filesOf(other)).toEqual([theirs]);
    expect(await filesOf(mine)).toEqual([cover]);
  });

  it("accepts only web links", () => {
    const parse = (websiteUrl: string | null) => schemas.create.safeParse({ ...baseInput, websiteUrl });
    expect(parse("www.example.mk/kontakt").data?.websiteUrl).toBe("https://www.example.mk/kontakt");
    expect(parse("http://example.mk").data?.websiteUrl).toBe("http://example.mk/");
    expect(parse("").data?.websiteUrl).toBeNull();
    for (const bad of ["javascript:alert(1)", "data:text/html,x", "ftp://example.mk", "example", "//"]) expect(parse(bad).success, bad).toBe(false);
  });

  it("is unreadable with the public anon key", async () => {
    const { data } = await anon.from("vendor_partners").select("id");
    expect(data ?? []).toEqual([]);
  });
});
