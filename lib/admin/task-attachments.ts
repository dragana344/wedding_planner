import "server-only";
import { randomUUID } from "crypto";
import { createServiceRoleClient } from "@/lib/supabase/service-role";
import { sniffImageType } from "@/lib/image-type";

// Photo/PDF attachments on internal admin tickets (0153). Same bytes-not-
// name/declared-MIME rule as the guest-facing uploads (SEC-005), scaled
// down for an admin-only, low-volume feature: no pending/confirm two-step,
// no quota — one direct upload per file, straight through the Server
// Action that creates the task or the comment (lib/admin/task-actions-core.ts).

export const ATTACHMENT_BUCKET = "admin-task-attachments";
const CONTENT_TYPES = { jpg: "image/jpeg", png: "image/png", webp: "image/webp", pdf: "application/pdf" } as const;

export const UNSUPPORTED_ATTACHMENT_ERROR = "Неподдржан тип прилог. Изберете JPEG, PNG, WebP или PDF.";

function isPdf(bytes: Uint8Array): boolean {
  return bytes.length >= 5 && bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46 && bytes[4] === 0x2d;
}

/** Sniffs the real file type from its first bytes and, if it's a photo or a
 * PDF, uploads it under a fresh name with that type. Throws a user-facing
 * message (unsupported type) otherwise — the caller never writes a row for a
 * file this rejected. */
export async function uploadTaskAttachment(file: File): Promise<string> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const image = sniffImageType(bytes);
  const extension = image === "jpg" || image === "png" || image === "webp" ? image : isPdf(bytes) ? "pdf" : null;
  if (!extension) throw new Error(UNSUPPORTED_ATTACHMENT_ERROR);
  const path = `${randomUUID()}.${extension}`;
  const { error } = await createServiceRoleClient()
    .storage.from(ATTACHMENT_BUCKET)
    // Bytes, not the File: for a File the browser-declared type wins over contentType.
    .upload(path, bytes, { contentType: CONTENT_TYPES[extension], cacheControl: "31536000" });
  if (error) throw error;
  return path;
}

/** Best-effort cleanup: a partially-failed upload batch, or a deleted task/comment's files. */
export async function removeTaskAttachments(paths: string[]): Promise<void> {
  if (paths.length === 0) return;
  await createServiceRoleClient().storage.from(ATTACHMENT_BUCKET).remove(paths);
}

/** Signed links to view them, valid an hour — same shape as the other
 * private buckets (lib/media/photos.ts listPhotos). */
export async function signedAttachmentUrls(paths: string[]): Promise<Map<string, string>> {
  if (paths.length === 0) return new Map();
  const { data, error } = await createServiceRoleClient().storage.from(ATTACHMENT_BUCKET).createSignedUrls(paths, 60 * 60);
  if (error) throw error;
  return new Map((data ?? []).filter((s): s is typeof s & { path: string; signedUrl: string } => Boolean(s.path && s.signedUrl)).map((s) => [s.path, s.signedUrl]));
}
