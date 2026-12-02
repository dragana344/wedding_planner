// @vitest-environment node
import { describe, it, expect } from "vitest";
import { NextRequest, NextResponse } from "next/server";
import {
  ALBUM_DEVICE_COOKIE,
  albumDevice,
  issueDeviceCookie,
  readDeviceCookie,
  uploaderDeviceHash,
  withDeviceCookie,
} from "@/lib/media/device";

// Group D task 1: the album page's device cookie. A random id signed by the
// server (HMAC), so a guest can't claim another device's uploads or budget by
// typing its id; the database only ever sees a per-event hash of it.

const request = (cookie?: string) =>
  new NextRequest("http://localhost/api/e/token/mine", { headers: cookie ? { cookie: `${ALBUM_DEVICE_COOKIE}=${cookie}` } : {} });

describe("album device cookie", () => {
  it("round-trips an issued value and gives every device its own id", () => {
    const a = issueDeviceCookie();
    const b = issueDeviceCookie();
    expect(a).toMatch(/^[A-Za-z0-9_-]{22}\.[0-9a-f]{64}$/);
    expect(readDeviceCookie(a)).toBe(a.split(".")[0]);
    expect(readDeviceCookie(a)).not.toBe(readDeviceCookie(b));
  });

  it("refuses a missing, malformed, unsigned or tampered value", () => {
    const value = issueDeviceCookie();
    const [id, sig] = value.split(".");
    const other = issueDeviceCookie().split(".")[0];
    for (const bad of [
      null,
      undefined,
      "",
      id, // no signature
      `${id}.`,
      `${id}.${"0".repeat(64)}`, // made-up signature
      `${other}.${sig}`, // another device's id under this signature
      `${id}.${sig.toUpperCase()}`,
      `${id}.${sig}.extra`,
      `short.${sig}`,
    ]) {
      expect(readDeviceCookie(bad), String(bad)).toBeNull();
    }
  });

  it("is signed with the server's secret: a value from another secret is not ours", () => {
    const original = process.env.IP_PSEUDONYM_SECRET;
    process.env.IP_PSEUDONYM_SECRET = "another-deployment";
    const foreign = issueDeviceCookie();
    process.env.IP_PSEUDONYM_SECRET = original;
    if (original === undefined) delete process.env.IP_PSEUDONYM_SECRET;
    expect(readDeviceCookie(foreign)).toBeNull();
  });

  it("reads the device from the request, or makes a fresh one when the cookie is missing or invalid", () => {
    const value = issueDeviceCookie();
    expect(albumDevice(request(value))).toEqual({ id: value.split(".")[0], fresh: false });

    const first = albumDevice(request());
    const second = albumDevice(request("forged.value"));
    expect(first.fresh).toBe(true);
    expect(second.fresh).toBe(true);
    expect(first.id).toMatch(/^[A-Za-z0-9_-]{22}$/);
    expect(first.id).not.toBe(second.id);
  });

  it("sets the cookie only for a fresh device: httpOnly, Secure, SameSite=Lax, the album API's path, a year", () => {
    const known = withDeviceCookie(NextResponse.json({ ok: true }), { id: issueDeviceCookie().split(".")[0], fresh: false });
    expect(known.headers.get("set-cookie")).toBeNull();

    const device = albumDevice(request());
    const header = withDeviceCookie(NextResponse.json({ ok: true }), device).headers.get("set-cookie")!;
    const [pair, ...attributes] = header.split("; ");
    expect(pair.startsWith(`${ALBUM_DEVICE_COOKIE}=`)).toBe(true);
    expect(readDeviceCookie(pair.slice(ALBUM_DEVICE_COOKIE.length + 1))).toBe(device.id);
    expect(attributes.sort()).toEqual(["HttpOnly", `Max-Age=${365 * 24 * 60 * 60}`, "Path=/api/e", "SameSite=Lax", "Secure"]);
  });
});

describe("uploaderDeviceHash (what event_photos.uploader_device stores)", () => {
  it("is a 64-hex hash, never the id, stable per event and different in every event", () => {
    const id = issueDeviceCookie().split(".")[0];
    const hash = uploaderDeviceHash("event-1", id);
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(hash).not.toContain(id);
    expect(uploaderDeviceHash("event-1", id)).toBe(hash);
    expect(uploaderDeviceHash("event-2", id)).not.toBe(hash);
    expect(uploaderDeviceHash("event-1", issueDeviceCookie().split(".")[0])).not.toBe(hash);
    // Not the cookie's own signature either: the stored value can't be used to forge the cookie.
    expect(issueDeviceCookie(id)).not.toContain(hash);
  });
});
