import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

// OBS-001, checked against the SDK itself. Version 11 dropped the setting we
// relied on (sendDefaultPii) without an error and collects everything unless
// told otherwise, so these tests look at what would really leave a browser.

// Tests run in Node, where the package hands out its server half.
vi.mock("@sentry/nextjs", () => vi.importActual("../../../node_modules/@sentry/nextjs/build/cjs/index.client.js"));

const NAME = "Ана Пробна";
const EMAIL = "ana.probna@example.com";

/** Every envelope: a header line, then a header and a body for each item. */
const sent: { type: string; body: Record<string, unknown>; raw: string }[] = [];
const settle = () => new Promise((resolve) => setTimeout(resolve, 60));

function hidePage(state: "hidden" | "visible") {
  Object.defineProperty(document, "visibilityState", { value: state, configurable: true });
  document.dispatchEvent(new Event("visibilitychange", { bubbles: true }));
}

beforeAll(async () => {
  vi.stubEnv("NEXT_PUBLIC_SENTRY_DSN", "https://key@o1.ingest.de.sentry.io/1");
  vi.stubGlobal("_sentryRelease", "test-release");
  vi.stubGlobal(
    "fetch",
    vi.fn(async (_url: string, init: { body: string | Uint8Array }) => {
      const text = typeof init.body === "string" ? init.body : new TextDecoder().decode(init.body);
      const lines = text.split("\n").slice(1).filter(Boolean);
      for (let i = 0; i + 1 < lines.length; i += 2) {
        sent.push({ type: JSON.parse(lines[i]).type, body: JSON.parse(lines[i + 1]), raw: lines[i + 1] });
      }
      return new Response("{}", { status: 200 });
    }),
  );
  window.history.pushState({}, "", `/invite/ana-i-marko-7x/guests?email=${EMAIL}`);
  document.cookie = "couple_session=secret-token";
  await import("@/instrumentation-client");
});

afterAll(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("what Sentry's SDK sends from a browser (OBS-001)", () => {
  it("sends nothing while a page works, not even that it was opened", async () => {
    await settle();
    hidePage("hidden");
    await settle();
    hidePage("visible");
    expect(sent.map((item) => item.type)).toEqual([]);
  });

  it("describes an error without a name, an address, a session or the visitor's IP", async () => {
    document.body.innerHTML = `<div class="cg-row"><button type="button" class="cg-del" aria-label="Избриши ${NAME}">x</button></div>`;
    document.querySelector("button")!.click();
    const { reportClientError } = await import("@/lib/report-error");
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    reportClientError(new Error(`Load failed: ${window.location.href}`));
    await settle();

    const events = sent.filter((item) => item.type === "event");
    expect(events).toHaveLength(1);
    const { raw, body } = events[0];
    for (const secret of [NAME, EMAIL, "ana-i-marko-7x", "secret-token"]) expect(raw).not.toContain(secret);
    // The click itself stays: it says what led to the error.
    expect(raw).toContain("button.cg-del");
    // "auto" would have Sentry store the IP address the report came from.
    expect((body.sdk as { settings: unknown }).settings).toEqual({ infer_ip: "never" });
    expect(body.user).toBeUndefined();
  });

  it("leaves every kind of data off, including kinds a later version adds", async () => {
    const { getClient } = await import("@sentry/nextjs");
    // Lines of our own source code around the error; the code is public.
    const { frameContextLines, ...collected } = getClient()!.getDataCollectionOptions();
    expect(frameContextLines).toBeGreaterThan(0);
    const on = (value: unknown): boolean => (Array.isArray(value) ? value.length > 0 : value !== null && typeof value === "object" ? Object.values(value).some(on) : value !== false);
    expect(Object.entries(collected).filter(([, value]) => on(value)).map(([kind]) => kind)).toEqual([]);
  });
});
