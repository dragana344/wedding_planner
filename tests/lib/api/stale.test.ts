import { describe, it, expect } from "vitest";
import { STALE_MESSAGE, StaleError, isStale, refuseStale, staleResponse } from "@/lib/api/stale";
import { loadedUpdatedAt } from "@/lib/api/schemas";
import { StaleSaveError, jsonOrThrow } from "@/lib/couple/client-utils";

// Group D decision 3: the shared pieces of "someone else changed this meanwhile".

describe("lib/api/stale", () => {
  it("staleResponse is a 409 with the message and the fresh row", async () => {
    const res = staleResponse({ id: "n1", content: "ново" });
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: "Некој друг го измени ова во меѓувреме.", current: { id: "n1", content: "ново" } });
  });

  it("refuseStale turns a thrown StaleError into that 409 and lets everything else through", async () => {
    const res = await refuseStale(async () => {
      throw new StaleError({ id: "g1" });
    });
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: STALE_MESSAGE, current: { id: "g1" } });

    expect((await refuseStale(async () => new Response("ok"))).status).toBe(200);
    await expect(
      refuseStale(async () => {
        throw new Error("друго");
      }),
    ).rejects.toThrow("друго");
  });

  it("isStale compares instants down to the microsecond, whatever the spelling; no version sent is never stale", () => {
    const stored = "2026-11-29T10:15:30.123456+00:00";
    expect(isStale(stored, stored)).toBe(false);
    expect(isStale("2026-11-29T10:15:30.123456Z", stored)).toBe(false);
    expect(isStale("2026-11-29T11:15:30.123456+01:00", stored)).toBe(false);
    expect(isStale("2026-11-29T10:15:30.123455+00:00", stored)).toBe(true); // one microsecond apart
    expect(isStale("2026-11-29T10:15:29.000000+00:00", stored)).toBe(true);
    expect(isStale(undefined, stored)).toBe(false);
    expect(isStale(null, stored)).toBe(false);
  });

  it("the request field accepts a timestamp or nothing, not other text", () => {
    expect(loadedUpdatedAt.safeParse("2026-11-29T10:15:30.123456+00:00").success).toBe(true);
    expect(loadedUpdatedAt.safeParse(undefined).success).toBe(true);
    expect(loadedUpdatedAt.safeParse("вчера").success).toBe(false);
    expect(loadedUpdatedAt.safeParse(5).success).toBe(false);
  });
});

describe("jsonOrThrow on a stale save", () => {
  it("throws a StaleSaveError carrying the fresh version on a 409", async () => {
    const res = new Response(JSON.stringify({ error: STALE_MESSAGE, current: { id: "n1" } }), { status: 409 });
    const err = await jsonOrThrow(res).catch((e) => e);
    expect(err).toBeInstanceOf(StaleSaveError);
    expect(err.message).toBe(STALE_MESSAGE);
    expect(err.current).toEqual({ id: "n1" });
  });

  it("keeps a 409 without a fresh version (e.g. a seating conflict) as a plain error", async () => {
    const err = await jsonOrThrow(new Response(JSON.stringify({ error: "Зафатено." }), { status: 409 })).catch((e) => e);
    expect(err).not.toBeInstanceOf(StaleSaveError);
    expect(err.message).toBe("Зафатено.");
  });
});
