// Browser-side media helpers for the guests' album page (C1, C7).
import { PHOTO_MAX_EDGE, fitWithin } from "@/lib/media/limits";
import { supabaseAnonKey, supabaseUrl } from "@/lib/env";

export const PHOTO_PROCESS_ERROR = "Оваа фотографија не може да се обработи. Обидете се со JPEG или направете screenshot.";

/** A photo this browser cannot decode (e.g. HEIC outside Safari). */
export class PhotoProcessError extends Error {
  constructor() {
    super(PHOTO_PROCESS_ERROR);
    this.name = "PhotoProcessError";
  }
}

type Canvas2D = { drawImage(image: CanvasImageSource, x: number, y: number, w: number, h: number): void };

async function encodeJpeg(bitmap: ImageBitmap, width: number, height: number, quality: number): Promise<Blob | null> {
  if (typeof OffscreenCanvas !== "undefined") {
    const canvas = new OffscreenCanvas(width, height);
    const ctx = canvas.getContext("2d") as Canvas2D | null;
    if (!ctx) return null;
    ctx.drawImage(bitmap, 0, 0, width, height);
    return canvas.convertToBlob({ type: "image/jpeg", quality });
  }
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  ctx.drawImage(bitmap, 0, 0, width, height);
  return new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", quality));
}

/**
 * Re-encodes a photo as a JPEG whose longer edge is at most 2560 px. Always
 * re-encoded, even when small: that also drops EXIF metadata such as the
 * phone's GPS position before the photo leaves the guest's device.
 */
export async function compressImage(file: File, maxEdge = PHOTO_MAX_EDGE): Promise<{ blob: Blob; width: number; height: number }> {
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
  } catch {
    throw new PhotoProcessError();
  }
  try {
    const { width, height } = fitWithin(bitmap.width, bitmap.height, maxEdge);
    const blob = await encodeJpeg(bitmap, width, height, 0.85);
    if (!blob) throw new PhotoProcessError();
    return { blob, width, height };
  } finally {
    bitmap.close();
  }
}

/** Length of a video in seconds, or NaN when the browser cannot tell. */
export function videoDuration(file: File): Promise<number> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const video = document.createElement("video");
    const done = (value: number) => {
      URL.revokeObjectURL(url);
      resolve(value);
    };
    video.preload = "metadata";
    video.onloadedmetadata = () => done(video.duration);
    video.onerror = () => done(NaN);
    video.src = url;
  });
}

/** A PUT of the file to a signed link, with what went wrong in words a guest can use. */
async function putFile(url: string, headers: Record<string, string>, blob: Blob): Promise<void> {
  let response: Response;
  try {
    response = await fetch(url, { method: "PUT", headers: { "content-type": blob.type || "application/octet-stream", ...headers }, body: blob });
  } catch {
    // The request never got an answer: offline, a dropped connection or a
    // phone that went to sleep mid-upload.
    throw new Error(UPLOAD_CONNECTION_LOST);
  }
  if (response.status === 413) throw new Error(UPLOAD_REFUSED_TOO_BIG);
  if (response.status === 401 || response.status === 403) throw new Error(UPLOAD_EXPIRED);
  if (!response.ok) throw new Error("upload failed");
}

/**
 * Sends a file to Storage through a signed upload URL (from our API). A plain
 * PUT rather than the supabase-js client: guests have no session to manage,
 * and the page ships less JavaScript to their phones.
 */
export async function putSignedUpload(bucket: string, path: string, token: string, blob: Blob): Promise<void> {
  const url = `${supabaseUrl()}/storage/v1/object/upload/sign/${bucket}/${path}?token=${encodeURIComponent(token)}`;
  await putFile(url, { apikey: supabaseAnonKey(), "x-upsert": "false" }, blob);
}

export const UPLOAD_FAILED = "Не успеа прикачувањето. Обидете се повторно.";
export const UPLOAD_CONNECTION_LOST = "Врската се прекина додека се прикачуваше. Проверете го интернетот и обидете се повторно.";
export const UPLOAD_REFUSED_TOO_BIG = "Серверот го одби фајлот затоа што е преголем. Обидете се со пократко или помало видео.";
export const UPLOAD_EXPIRED = "Времето за прикачување истече. Обидете се повторно.";
const UPLOAD_MESSAGES = new Set([UPLOAD_CONNECTION_LOST, UPLOAD_REFUSED_TOO_BIG, UPLOAD_EXPIRED]);

/** A refusal from our API: the server's message with its HTTP status (429 = a limit, shown as a calm notice). */
export class RequestError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = "RequestError";
    this.status = status;
  }
}

/** POST JSON; returns the body or throws the server's message. */
export async function postJson<T>(url: string, body: unknown, fallback = UPLOAD_FAILED, timeoutMs?: number): Promise<T> {
  const res = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
    ...(timeoutMs ? { signal: AbortSignal.timeout(timeoutMs) } : {}),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new RequestError(typeof data.error === "string" ? data.error : fallback, res.status);
  return data as T;
}

/**
 * What to tell the guest about a failed upload: the server's own words, one
 * of the messages above, or the generic one — never a browser's raw error.
 */
export function uploadErrorMessage(err: unknown): string {
  // fetch() rejects with a TypeError when our API gave no answer at all.
  if (err instanceof TypeError) return UPLOAD_CONNECTION_LOST;
  if (err instanceof RequestError && err.message) return err.message;
  if (err instanceof Error && UPLOAD_MESSAGES.has(err.message)) return err.message;
  return UPLOAD_FAILED;
}

/** Runs an upload start; the album page passes one that orders the first starts (see GuestAlbum's start gate). */
export type UploadStart = <T>(run: () => Promise<T>) => Promise<T>;

/**
 * Uploads a blob through a signed URL from `startUrl`, which gets `{ bytes,
 * ...extra }`; returns the pending path to confirm. The API answers with a
 * ready link (R2) or with a Supabase bucket and token (lib/media/storage).
 */
export async function signedUpload(
  startUrl: string,
  blob: Blob,
  extra: Record<string, unknown> = {},
  start: UploadStart = (run) => run(),
): Promise<string> {
  const upload = await start(() => postJson<{ path: string; url: string } | { path: string; token: string; bucket: string }>(startUrl, { ...extra, bytes: blob.size }));
  try {
    if ("url" in upload) await putFile(upload.url, {}, blob);
    else await putSignedUpload(upload.bucket, upload.path, upload.token, blob);
  } catch (err) {
    throw new Error(err instanceof Error && UPLOAD_MESSAGES.has(err.message) ? err.message : UPLOAD_FAILED);
  }
  return upload.path;
}
