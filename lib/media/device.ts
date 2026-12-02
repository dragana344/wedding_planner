import "server-only";
import { randomBytes, timingSafeEqual } from "crypto";
import type { NextRequest } from "next/server";
import { pseudonymize } from "@/lib/security/pseudonym";

// The album page's device cookie (group D task 1). A guest has no login, so
// "this phone" is a random id in a signed, httpOnly cookie the album's API
// sets when the guest first starts an upload — not by opening the page, and
// not by listing or deleting. It is what the upload limits count per (a whole
// hall shares one IP address) and what links a guest's own uploads back to
// them for "Вашите прикачени". Same signing as the greeting tickets
// (lib/couple/invite-greetings.ts), with its own purpose.

export const ALBUM_DEVICE_COOKIE = "album_device";
export const ALBUM_DEVICE_COOKIE_DAYS = 365;
/** Sent only to the album's API (/api/e/<token>/…), never with pages or other routes. */
export const ALBUM_DEVICE_COOKIE_PATH = "/api/e";

export type AlbumDevice = {
  id: string;
  /** True when this request came without a valid cookie and the id was just made. */
  fresh: boolean;
};

function signature(id: string): string {
  return pseudonymize("album-device", id);
}

/** A cookie value for `id` (a new random one by default): "<id>.<signature>". */
export function issueDeviceCookie(id: string = randomBytes(16).toString("base64url")): string {
  return `${id}.${signature(id)}`;
}

/** The device id a cookie value names, or null when it is missing, malformed or not signed by us. */
export function readDeviceCookie(value: string | null | undefined): string | null {
  if (!value) return null;
  const match = /^([A-Za-z0-9_-]{22})\.([0-9a-f]{64})$/.exec(value);
  if (!match) return null;
  const [, id, sig] = match;
  const expected = Buffer.from(signature(id));
  const given = Buffer.from(sig);
  return given.length === expected.length && timingSafeEqual(given, expected) ? id : null;
}

/** The device behind a request: the cookie's, or a new one for `withDeviceCookie` to hand out (upload starts only). */
export function albumDevice(request: NextRequest): AlbumDevice {
  const known = readDeviceCookie(request.cookies.get(ALBUM_DEVICE_COOKIE)?.value);
  if (known) return { id: known, fresh: false };
  return { id: randomBytes(16).toString("base64url"), fresh: true };
}

/** Sets the cookie on the response when the device is new. */
export function withDeviceCookie<R extends Response>(response: R, device: AlbumDevice): R {
  if (!device.fresh) return response;
  response.headers.append(
    "Set-Cookie",
    `${ALBUM_DEVICE_COOKIE}=${issueDeviceCookie(device.id)}; Path=${ALBUM_DEVICE_COOKIE_PATH}; Max-Age=${ALBUM_DEVICE_COOKIE_DAYS * 24 * 60 * 60}; HttpOnly; Secure; SameSite=Lax`,
  );
  return response;
}

/**
 * What event_photos.uploader_device stores (0200): a keyed hash of the device
 * id made for this one event, never the id itself, so uploads can't be
 * matched across albums and a database copy can't forge the cookie.
 */
export function uploaderDeviceHash(eventId: string, deviceId: string): string {
  return pseudonymize(`album-uploader:${eventId}`, deviceId);
}
