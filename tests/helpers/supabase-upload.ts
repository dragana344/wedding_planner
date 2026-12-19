import type { MediaUpload } from "@/lib/media/storage";

/** The Supabase form of an upload start: what the album gets while R2 is off. */
export function supabaseUpload(upload: MediaUpload): { path: string; token: string; bucket: string } {
  if ("url" in upload) throw new Error("expected an upload to Supabase, got one to R2");
  return upload;
}
