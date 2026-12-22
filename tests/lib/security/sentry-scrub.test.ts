// @vitest-environment node
import { describe, it, expect } from "vitest";
import type { ErrorEvent } from "@sentry/nextjs";
import { scrubEvent } from "@/lib/sentry-scrub";

describe("Sentry event scrubbing (OBS-001)", () => {
  it("drops bodies, cookies, headers, query strings, user and slugs; redacts personal fields", () => {
    const event = {
      type: undefined,
      request: {
        method: "POST",
        url: "https://app.example.mk/api/invite/Xy12_abcDEF3/rsvp?ref=mail",
        data: '{"full_name":"Ана Петровска","phone":"+38970111222"}',
        cookies: { couple_session: "secret-token" },
        headers: { cookie: "couple_session=secret-token", "user-agent": "x" },
        query_string: "ref=mail",
      },
      user: { id: "u1", email: "a@b.mk", ip_address: "1.2.3.4" },
      extra: { guest: { full_name: "Ана Петровска", party_size: 2 }, password: "hunter2" },
      breadcrumbs: [{ category: "fetch", data: { url: "/api/invite/Xy12_abcDEF3/rsvp", method: "POST" } }],
    } as unknown as ErrorEvent;

    const raw = JSON.stringify(scrubEvent(event));
    for (const secret of ["Ана Петровска", "+38970111222", "secret-token", "a@b.mk", "1.2.3.4", "hunter2", "Xy12_abcDEF3", "ref=mail"]) {
      expect(raw).not.toContain(secret);
    }
    const scrubbed = scrubEvent(event);
    expect(scrubbed.request).toEqual({ method: "POST", url: "https://app.example.mk/api/invite/:slug/rsvp" });
    expect((scrubbed.extra!.guest as { party_size: number }).party_size).toBe(2);
  });

  it("hides the album's QR link and the invitation link wherever an address can sit", () => {
    const event = {
      type: undefined,
      message: "Load failed: https://app.example.mk/e/Kx81_abcDEF3",
      transaction: "/e/Kx81_abcDEF3",
      request: { url: "https://app.example.mk/e/Kx81_abcDEF3?from=qr" },
      // What Sentry's Next.js hook adds to every server error.
      contexts: { nextjs: { request_path: "/api/e/Kx81_abcDEF3/photos", route_type: "route" } },
      exception: {
        values: [
          {
            type: "TypeError",
            value: "Failed to fetch /invite/Xy12_abcDEF3?g=personal-token-9",
            stacktrace: { frames: [{ filename: "https://app.example.mk/e/Kx81_abcDEF3", lineno: 1 }, { filename: "app:///_next/server/app/e/[token]/page.js", lineno: 7 }] },
          },
        ],
      },
      breadcrumbs: [
        { category: "navigation", data: { from: "/e/Kx81_abcDEF3", to: "/e/Kx81_abcDEF3/mine" } },
        { category: "console", message: "GET /e/Kx81_abcDEF3", data: { arguments: ["GET /e/Kx81_abcDEF3"] } },
      ],
    } as unknown as ErrorEvent;

    const scrubbed = scrubEvent(event);

    const raw = JSON.stringify(scrubbed);
    for (const secret of ["Kx81_abcDEF3", "Xy12_abcDEF3", "personal-token-9"]) expect(raw).not.toContain(secret);
    expect(scrubbed.contexts!.nextjs).toEqual({ request_path: "/api/e/:token/photos", route_type: "route" });
    // The file name of a route's own code stays, so the stack still leads to the source.
    expect(scrubbed.exception!.values![0].stacktrace!.frames![1]).toEqual({ filename: "app:///_next/server/app/e/[token]/page.js", lineno: 7 });
  });

  it("keeps the names on our buttons out of the record of clicks", () => {
    const event = {
      type: undefined,
      breadcrumbs: [
        { category: "ui.click", message: 'div.cg-row > button.btn.cg-del[aria-label="Избриши Ана Петровска"][type="button"]' },
        { category: "ui.input", message: 'section[aria-label="Плаќања за "Бенд Ѕвезди""] > input.fld[name="a@b.mk"]' },
        { category: "navigation", message: "stays", data: { from: "/couple", to: "/couple/guests" } },
      ],
    } as unknown as ErrorEvent;

    expect(scrubEvent(event).breadcrumbs!.map((b) => b.message)).toEqual([
      "div.cg-row > button.btn.cg-del[aria-label][type]",
      "section[aria-label] > input.fld[name]",
      "stays",
    ]);
  });
});
