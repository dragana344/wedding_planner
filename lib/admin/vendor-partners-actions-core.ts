import "server-only";
import { db, revalidatePathSafe } from "@/lib/admin/action-kit";
import { z } from "zod";
import type { AdminContext } from "@/lib/admin/guard";
import { randomUUID } from "crypto";
import { sniffImageType } from "@/lib/image-type";
import { VENDOR_PARTNER_CATEGORIES } from "@/lib/vendor-partners/categories";
import { webLink } from "@/lib/vendor-partners/links";
import { errorFields, log } from "@/lib/log";
import { VENDOR_PHOTO_MAX_BYTES, VENDOR_PHOTO_TOO_LARGE, VENDOR_PHOTO_TYPE_ERROR } from "@/lib/vendor-partners/photo-limits";

const revalidateAll = () => {
  revalidatePathSafe("/admin/vendors");
  revalidatePathSafe("/couple/partners");
  revalidatePathSafe("/");
};

const NOT_FOUND = "Соработникот не постои.";
const BUCKET = "vendor-partner-photos";
const CONTENT_TYPES = { jpg: "image/jpeg", png: "image/png", gif: "image/gif", webp: "image/webp", avif: "image/avif" } as const;

/** Photos the row no longer points to. A failure leaves an unused file behind, never a broken page. */
async function removeFiles(paths: string[]): Promise<void> {
  if (paths.length === 0) return;
  const { error } = await db().storage.from(BUCKET).remove(paths);
  if (error) log("error", "vendor_photo_remove_failed", errorFields(error));
}

async function photosOf(vendorId: string): Promise<{ cover_photo_path: string | null; gallery_photo_paths: string[] }> {
  const { data, error } = await db().from("vendor_partners").select("cover_photo_path, gallery_photo_paths").eq("id", vendorId).maybeSingle();
  if (error) throw error;
  if (!data) throw new Error(NOT_FOUND);
  return data as { cover_photo_path: string | null; gallery_photo_paths: string[] };
}

/** An optional http(s) link; a bare "www.example.mk" gets https://. */
const link = z
  .string()
  .trim()
  .max(300, "Линкот е предолг.")
  .nullable()
  .transform((v, ctx) => {
    if (!v) return null;
    const url = webLink(v);
    if (!url) ctx.addIssue({ code: "custom", message: "Внесете валиден линк (https://...)." });
    return url;
  });

const vendor = {
  category: z.enum(VENDOR_PARTNER_CATEGORIES),
  name: z.string().trim().min(1, "Внесете име.").max(100, "Името е предолго."),
  city: z.string().trim().min(1, "Внесете град.").max(60, "Градот е предолг."),
  shortDescription: z.string().trim().min(1, "Внесете краток опис.").max(200, "Описот е предолг."),
  fullDescription: z
    .string()
    .trim()
    .max(2000, "Описот е предолг.")
    .nullable()
    .transform((v) => v || null),
  phone: z
    .string()
    .trim()
    .max(40, "Бројот е предолг.")
    .nullable()
    .transform((v) => v || null),
  viberPhone: z
    .string()
    .trim()
    .max(40, "Бројот е предолг.")
    .nullable()
    .transform((v) => v || null),
  whatsappPhone: z
    .string()
    .trim()
    .max(40, "Бројот е предолг.")
    .nullable()
    .transform((v) => v || null),
  websiteUrl: link,
  instagramUrl: link,
  facebookUrl: link,
  isFeatured: z.boolean(),
};

export const vendorPartnerSchemas = {
  create: z.object(vendor),
  update: z.object({ vendorId: z.string().uuid(), ...vendor }),
  id: z.object({ vendorId: z.string().uuid() }),
  uploadPhoto: z.object({
    vendorId: z.string().uuid(),
    purpose: z.enum(["cover", "gallery"]),
    file: z.instanceof(File),
  }),
  removeGalleryPhoto: z.object({ vendorId: z.string().uuid(), path: z.string().min(1) }),
};

type VendorInput = z.infer<typeof vendorPartnerSchemas.create>;

const toRow = (i: VendorInput) => ({
  category: i.category,
  name: i.name,
  city: i.city,
  short_description: i.shortDescription,
  full_description: i.fullDescription,
  phone: i.phone,
  viber_phone: i.viberPhone,
  whatsapp_phone: i.whatsappPhone,
  website_url: i.websiteUrl,
  instagram_url: i.instagramUrl,
  facebook_url: i.facebookUrl,
  is_featured: i.isFeatured,
});

export const vendorPartnerActionCore = {
  // ctx is part of the shape adminAction calls every core function with.
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  async create(i: VendorInput, _ctx: AdminContext) {
    const { data, error } = await db().from("vendor_partners").insert(toRow(i)).select("id").single();
    if (error) throw error;
    const vendorId = data.id as string;
    revalidateAll();
    return { data: { id: vendorId }, audit: { action: "admin_vendor_partner_created", targetId: vendorId } };
  },

  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  async update(i: z.infer<typeof vendorPartnerSchemas.update>, _ctx: AdminContext) {
    const { data, error } = await db()
      .from("vendor_partners")
      .update({ ...toRow(i), updated_at: new Date().toISOString() })
      .eq("id", i.vendorId)
      .select("id");
    if (error) throw error;
    if (!data || data.length === 0) throw new Error(NOT_FOUND);
    revalidateAll();
    return { data: null, audit: { action: "admin_vendor_partner_updated", targetId: i.vendorId } };
  },

  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  async remove(i: z.infer<typeof vendorPartnerSchemas.id>, _ctx: AdminContext) {
    const row = await photosOf(i.vendorId);
    const { data, error } = await db().from("vendor_partners").delete().eq("id", i.vendorId).select("id");
    if (error) throw error;
    if (!data || data.length === 0) throw new Error(NOT_FOUND);
    await removeFiles([row.cover_photo_path, ...row.gallery_photo_paths].filter((p): p is string => !!p));
    revalidateAll();
    return { data: null, audit: { action: "admin_vendor_partner_deleted", targetId: i.vendorId } };
  },

  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  async uploadPhoto(i: z.infer<typeof vendorPartnerSchemas.uploadPhoto>, _ctx: AdminContext) {
    if (i.file.size > VENDOR_PHOTO_MAX_BYTES) throw new Error(VENDOR_PHOTO_TOO_LARGE);
    // The type comes from the bytes, not from the file's name or what the browser says.
    const bytes = new Uint8Array(await i.file.arrayBuffer());
    const extension = sniffImageType(bytes);
    if (!extension) throw new Error(VENDOR_PHOTO_TYPE_ERROR);
    const row = await photosOf(i.vendorId);
    const path = `${i.vendorId}/${i.purpose}-${randomUUID()}.${extension}`;
    const { error: uploadError } = await db()
      .storage.from(BUCKET)
      .upload(path, bytes, { contentType: CONTENT_TYPES[extension], cacheControl: "31536000" });
    if (uploadError) throw uploadError;
    const { error } = await db()
      .from("vendor_partners")
      .update(i.purpose === "cover" ? { cover_photo_path: path } : { gallery_photo_paths: [...row.gallery_photo_paths, path] })
      .eq("id", i.vendorId);
    if (error) {
      await removeFiles([path]);
      throw error;
    }
    if (i.purpose === "cover" && row.cover_photo_path) await removeFiles([row.cover_photo_path]);
    revalidateAll();
    return { data: { path }, audit: { action: "admin_vendor_partner_photo_uploaded", targetId: i.vendorId } };
  },

  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  async removeGalleryPhoto(i: z.infer<typeof vendorPartnerSchemas.removeGalleryPhoto>, _ctx: AdminContext) {
    const row = await photosOf(i.vendorId);
    // Only a photo of this partner: the path comes from the browser.
    if (!i.path.startsWith(`${i.vendorId}/`) || !row.gallery_photo_paths.includes(i.path)) throw new Error("Фотографијата не постои.");
    const nextPaths = row.gallery_photo_paths.filter((p) => p !== i.path);
    const { error } = await db().from("vendor_partners").update({ gallery_photo_paths: nextPaths }).eq("id", i.vendorId);
    if (error) throw error;
    await removeFiles([i.path]);
    revalidateAll();
    return { data: null, audit: { action: "admin_vendor_partner_photo_removed", targetId: i.vendorId } };
  },
};
