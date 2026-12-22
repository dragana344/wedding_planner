// @vitest-environment node
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

// OBS-001, the server's half of sentry-sdk.test.ts: what leaves the server for
// Sentry when a request fails. A small server on this machine stands in for
// both Supabase and Sentry.

// Up here because a report quotes the lines of code around the error.
const EMAIL = "ana.probna@example.com";
const HEADERS = { cookie: "couple_session=secret-token", "x-forwarded-for": "203.0.113.9" };
const SECRETS = [EMAIL, "ana-i-marko-7x", "secret-token", "203.0.113.9"];
const PATH = `/invite/ana-i-marko-7x?email=${EMAIL}`;
const envelopes: string[] = [];
let server: Server;

beforeAll(async () => {
  server = createServer((req, res) => {
    let body = "";
    req.setEncoding("utf8");
    req.on("data", (chunk: string) => (body += chunk));
    req.on("end", () => {
      if (req.url!.includes("/envelope/")) envelopes.push(body);
      res.setHeader("content-type", "application/json");
      res.end("{}");
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  vi.stubEnv("NEXT_PUBLIC_SENTRY_DSN", `http://key@127.0.0.1:${port}/1`);
  vi.stubEnv("SENTRY_NAME", "test");
});

afterAll(async () => {
  const { close } = await import("@sentry/nextjs");
  await close(1000);
  await new Promise((resolve) => server.close(resolve));
  vi.unstubAllEnvs();
});

describe("what Sentry's SDK sends from the server (OBS-001)", () => {
  it("describes a failed request without the people our database was asked about", async () => {
    const { onRequestError, register } = await import("@/instrumentation");
    const { flush, withIsolationScope } = await import("@sentry/nextjs");
    await register();
    const { port } = server.address() as AddressInfo;

    await withIsolationScope(async () => {
      await fetch(`http://127.0.0.1:${port}/rest/v1/guests?email=eq.${EMAIL}&select=full_name`);
      onRequestError(
        new Error("Guest lookup failed"),
        { path: PATH, method: "GET", headers: HEADERS },
        { routerKind: "App Router", routePath: "/invite/[slug]", routeType: "render" } as Parameters<typeof onRequestError>[2],
      );
      await flush(2000);
    });

    const events = envelopes.filter((body) => body.includes("Guest lookup failed"));
    expect(events).toHaveLength(1);
    // The call to the database stays, without what it asked for.
    expect(events[0]).toContain("/rest/v1/guests");
    for (const secret of SECRETS) expect(events[0]).not.toContain(secret);
  });
});
