import "server-only";
import { NextResponse } from "next/server";
import { z, type ZodType } from "zod";
import { withPublic, type PublicHandlerContext, type RouteHandler } from "@/lib/api/handler";
import { getAlbumByToken, type PublicAlbum } from "@/lib/media/album";
import { eventHasFeature } from "@/lib/entitlements/server";
import { LOCKED_MESSAGE, type FeatureKey } from "@/lib/entitlements/features";
import { MAX_PHOTO_BYTES } from "@/lib/media/limits";
import { albumDevice, withDeviceCookie, type AlbumDevice } from "@/lib/media/device";
import { uuid } from "@/lib/api/schemas";
import { checkRateLimit, type RateLimitRule, type RateLimitStore } from "@/lib/security/rate-limit";

// Shared plumbing for the guests' album routes (/api/e/<token>/…). Kept here,
// not in lib/api/schemas.ts and RATE_LIMITS, so parallel sessions editing
// those files don't collide with this one.

export const ALBUM_NOT_FOUND_ERROR = "Албумот не постои.";
export const CONSENT_REQUIRED_ERROR = "Потребна е согласност за прикажување во албумот.";
export const ALBUM_UPLOAD_ERROR = "Не успеа прикачувањето. Обидете се повторно.";
export const OWN_UPLOAD_NOT_FOUND_ERROR = "Ова веќе не е во албумот.";
export const GREETING_ERROR = "Не успеа испраќањето на честитката. Обидете се повторно.";

/**
 * SEC-002 budgets for the public album: generous for a wedding, tight for
 * abuse. Uploads are counted per device (the album_device cookie,
 * lib/media/device.ts), not per IP: a hall full of guests shares the venue's
 * one Wi-Fi address. A request without the cookie (a device's very first
 * upload, which is what sets it) is counted on its IP instead. A script can mint cookies, so two backstops stay behind the
 * per-device budget: a high ceiling per IP and a cap per event.
 */
export const ALBUM_RATE_LIMITS = {
  /** Photo uploads per device per album. */
  upload: { bucket: "album-upload", limit: 120, windowSeconds: 3600, failClosed: false },
  /** Photo uploads from one IP to one album, whatever the cookies say. */
  uploadPerIp: { bucket: "album-upload-ip", limit: 3000, windowSeconds: 3600, failClosed: false },
  /** All photo uploads to one album, whoever sends them. */
  uploadPerEvent: { bucket: "album-upload-event", limit: 3000, windowSeconds: 3600, failClosed: false },
  /**
   * Album videos per device per album. Videos wait unconfirmed in a 500
   * MB-per-file bucket, so their starts are budgeted tighter than photos'
   * (15 MB, own bucket); the per-event cap is what bounds the storage.
   */
  videoUpload: { bucket: "album-video", limit: 30, windowSeconds: 3600, failClosed: false },
  /** Below the event's cap, or it could never be reached first: one address minting cookies leaves half the event's budget to everyone else. */
  videoUploadPerIp: { bucket: "album-video-ip", limit: 150, windowSeconds: 3600, failClosed: false },
  videoUploadPerEvent: { bucket: "album-video-event", limit: 300, windowSeconds: 3600, failClosed: false },
  /** "Вашите прикачени": listing and deleting, per IP per album (a backstop only). */
  mine: { bucket: "album-mine", limit: 6000, windowSeconds: 3600, failClosed: false },
  /** The video of a greeting sent from the invitation, per IP per invitation. */
  greetingVideo: { bucket: "greeting-video", limit: 5, windowSeconds: 3600, failClosed: false },
  /** Greetings per IP per album. Guests on the venue's Wi-Fi share one IP. */
  greeting: { bucket: "greeting", limit: 10, windowSeconds: 3600, failClosed: false },
  /** Typing a name to unlock the greeting box before answering (0152), shared-link only. */
  greetingIdentify: { bucket: "greeting-identify", limit: 20, windowSeconds: 3600, failClosed: false },
} satisfies Record<string, RateLimitRule>;

export type AlbumUploadKind = "photo" | "video";

/** What a guest reads when a budget is used up: a calm "later", never an error (the page shows it as a notice). */
export const ALBUM_LIMIT_MESSAGES: Record<AlbumUploadKind, string> = {
  photo: "Прикачивте многу фотографии — обидете се повторно за неколку минути.",
  video: "Прикачивте многу видеа — обидете се повторно за неколку минути.",
};

type AlbumUploader = { token: string; eventId: string; device: AlbumDevice; ip: string };

/**
 * The budgets one upload start counts against, in the order they are checked:
 * the device's own (the IP's when the request brought no valid cookie), the
 * IP ceiling, then the event's. The first one used up answers, so a device
 * over its own budget doesn't eat into the hall's or the event's.
 */
export function albumUploadLimits(kind: AlbumUploadKind, who: AlbumUploader): readonly (readonly [RateLimitRule, string])[] {
  const L = ALBUM_RATE_LIMITS;
  const [perDevice, perIp, perEvent] =
    kind === "video" ? [L.videoUpload, L.videoUploadPerIp, L.videoUploadPerEvent] : [L.upload, L.uploadPerIp, L.uploadPerEvent];
  const byIp = `${who.token}:${who.ip}`;
  return [
    [perDevice, who.device.fresh ? byIp : `${who.token}:device:${who.device.id}`],
    [perIp, byIp],
    [perEvent, who.eventId],
  ];
}

/** Counts one upload start; a 429 with the calm message when a budget is used up, else null. */
export async function checkAlbumUploadLimits(kind: AlbumUploadKind, who: AlbumUploader, store?: RateLimitStore): Promise<NextResponse | null> {
  for (const [rule, subject] of albumUploadLimits(kind, who)) {
    const limit = await checkRateLimit(rule, subject, store);
    if (!limit.ok) return NextResponse.json({ error: ALBUM_LIMIT_MESSAGES[kind] }, { status: 429, headers: { "Retry-After": "300" } });
  }
  return null;
}

export const albumParams = z.object({ token: z.string().regex(/^[A-Za-z0-9_-]{22,64}$/) });
type AlbumParams = z.infer<typeof albumParams>;
/** One of the guest's own uploads: /api/e/<token>/mine/<id>. */
export const ownUploadParams = albumParams.extend({ id: uuid });

export const photoUploadBody = z.object({ bytes: z.number().int().min(1).max(MAX_PHOTO_BYTES + 1) });
export const videoUploadBody = z.object({
  bytes: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER),
  /** The length the guest's browser measured; null when it couldn't tell. */
  seconds: z.number().min(0).max(86400).nullish(),
});

export const videoConfirmBody = z.object({
  path: z.string().min(1).max(200),
  consent: z.literal(true, { error: CONSENT_REQUIRED_ERROR }),
  uploader_name: z.string().max(120).nullish(),
});

export const photoConfirmBody = z.object({
  path: z.string().min(1).max(200),
  consent: z.literal(true, { error: CONSENT_REQUIRED_ERROR }),
  uploader_name: z.string().max(120).nullish(),
  width: z.number().int().min(1).max(20000).optional(),
  height: z.number().int().min(1).max(20000).optional(),
});

/** Who sends a greeting from the invitation: a personal link's token, or the RSVP's ticket (0151). */
const greetingSender = {
  guest_token: z.string().max(64).nullish(),
  ticket: z.string().max(200).nullish(),
};
const hasSender = (b: { guest_token?: string | null; ticket?: string | null }) => Boolean(b.guest_token || b.ticket);

export const invitationGreetingBody = z
  .object({ ...greetingSender, message: z.string().max(1000), video_path: z.string().min(1).max(200).nullish() })
  .refine(hasSender);

export const invitationGreetingVideoBody = z
  .object({ ...greetingSender, bytes: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER), seconds: z.number().min(0).max(86400).nullish() })
  .refine(hasSender);

/** Shared link, before answering (0152): just a name, to get a greeting ticket. */
export const invitationGreetingIdentifyBody = z.object({
  full_name: z.string().trim().min(1).max(120),
  // 0179: the same hints the shared-link RSVP uses to find the guest.
  phone: z.string().max(50).nullable().optional(),
  remember: z.string().max(200).nullable().optional(),
});

/** 403 with the locked-feature message (admin spec §4.4). */
export function lockedResponse(): NextResponse {
  return NextResponse.json({ error: LOCKED_MESSAGE }, { status: 403 });
}

/**
 * A public route under /api/e/<token>: the token must name an album (else
 * 404), and the album's event must have every one of the route's plan
 * `feature`s (else 403 with the locked message); then the handler gets the
 * album and the caller's device alongside the usual context. Uploads name
 * their features; listing and deleting one's own uploads name none, so they
 * keep working after a downgrade. Only a route with `issueDevice` (the two
 * upload starts) hands a device seen for the first time its cookie: opening
 * the album page, or listing and deleting, never sets one.
 */
export function withGuestAlbum<B = undefined, P extends AlbumParams = AlbumParams>(
  handler: (ctx: PublicHandlerContext<P, B> & { album: PublicAlbum; device: AlbumDevice }) => Promise<Response>,
  options: {
    body?: ZodType<B>;
    params?: ZodType<P>;
    fallbackError: string;
    feature?: FeatureKey | readonly FeatureKey[];
    /** Set the device cookie with the response when the request brought none. */
    issueDevice?: boolean;
  },
): RouteHandler<P> {
  const notFound = () => NextResponse.json({ error: ALBUM_NOT_FOUND_ERROR }, { status: 404 });
  const { feature = [], issueDevice = false, params = albumParams as unknown as ZodType<P>, ...rest } = options;
  const features: readonly FeatureKey[] = typeof feature === "string" ? [feature] : feature;
  return withPublic<P, B>(
    async (ctx) => {
      const album = await getAlbumByToken(ctx.params.token);
      if (!album) return notFound();
      for (const key of features) {
        if (!(await eventHasFeature(album.eventId, key))) return lockedResponse();
      }
      const device = albumDevice(ctx.request);
      const response = await handler({ ...ctx, album, device });
      return issueDevice ? withDeviceCookie(response, device) : response;
    },
    { params, invalidParamsError: ALBUM_NOT_FOUND_ERROR, ...rest },
  );
}
