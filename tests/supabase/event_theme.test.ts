import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { createClient } from "@supabase/supabase-js";
import { NextRequest } from "next/server";
import * as themeRoute from "@/app/api/couple/theme/route";
import * as invitationRoute from "@/app/api/couple/invitation/route";

// 0227: the couple's colour theme of the event. NULL is the standard for the
// event's type; the column bounds only the shape, the route the approved ids;
// saving it raises no change mark or audit row for the venue.

const admin = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false } });
let planId: string;
let venueId: string;
let eventId: string;

const patch = (body: unknown, headers: Record<string, string> = {}) =>
  themeRoute.PATCH(
    new NextRequest("http://localhost/api/couple/theme", {
      method: "PATCH",
      headers: { "x-couple-event-id": eventId, "content-type": "application/json", ...headers },
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({}) } as never,
  );
const themeOf = async () => (await admin.from("events").select("theme_id").eq("id", eventId).single()).data!.theme_id;

beforeAll(async () => {
  planId = (await admin.from("plans").insert({ name: `Theme ${Date.now()}` }).select("id").single()).data!.id;
  await admin.from("plan_features").insert([
    { plan_id: planId, feature_key: "max_active_events", enabled: true },
    { plan_id: planId, feature_key: "invitation", enabled: true },
  ]);
  venueId = (await admin.from("venues").insert({ name: "Theme Venue", plan_id: planId }).select("id").single()).data!.id;
  eventId = (await admin.from("events").insert({ venue_id: venueId, couple_names: "T & T", event_date: "2099-05-01" }).select("id").single()).data!.id;
});

afterAll(async () => {
  await admin.from("venues").delete().eq("id", venueId);
  await admin.from("plans").delete().eq("id", planId);
});

describe("0227: events.theme_id", () => {
  it("starts as the standard (null) for an event that never picked", async () => {
    expect(await themeOf()).toBeNull();
  });

  it("refuses an id that is not a short slug", async () => {
    for (const bad of ["Bad Colour!", "x".repeat(33), ""]) {
      const { error } = await admin.from("events").update({ theme_id: bad }).eq("id", eventId);
      expect(error, bad).not.toBeNull();
    }
  });

  it("stores an approved colour through the route, and null puts the standard back", async () => {
    const saved = await patch({ theme_id: "sage" });
    expect(saved.status).toBe(200);
    expect(await themeOf()).toBe("sage");
    const reset = await patch({ theme_id: null });
    expect(reset.status).toBe(200);
    expect(await themeOf()).toBeNull();
  });

  it("refuses a colour that is not approved (or a missing one) and leaves the saved one alone", async () => {
    await patch({ theme_id: "forest" });
    for (const body of [{ theme_id: "hot-pink" }, { theme_id: 5 }, {}, { theme: "sage" }]) {
      const res = await patch(body);
      expect(res.status, JSON.stringify(body)).toBe(400);
    }
    expect(await themeOf()).toBe("forest");
  });

  it("is refused in the memories period and for a read-only venue, like every couple write", async () => {
    expect((await patch({ theme_id: "burgundy" }, { "x-couple-access-phase": "memories" })).status).toBe(403);
    expect((await patch({ theme_id: "burgundy" }, { "x-couple-venue-read-only": "1" })).status).toBe(403);
    expect(await themeOf()).toBe("forest");
  });

  it("needs a couple session", async () => {
    const res = await themeRoute.PATCH(
      new NextRequest("http://localhost/api/couple/theme", { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ theme_id: "sage" }) }),
      { params: Promise.resolve({}) } as never,
    );
    expect(res.status).toBe(401);
  });

  it("raises no change mark and no audit row for the venue", async () => {
    const before = await admin.from("event_changes").select("id", { count: "exact", head: true }).eq("event_id", eventId);
    const auditBefore = await admin.from("audit_log").select("id", { count: "exact", head: true }).eq("event_id", eventId);
    await patch({ theme_id: "dusty-blue" });
    await patch({ theme_id: null });
    const after = await admin.from("event_changes").select("id", { count: "exact", head: true }).eq("event_id", eventId);
    const auditAfter = await admin.from("audit_log").select("id", { count: "exact", head: true }).eq("event_id", eventId);
    expect(after.count).toBe(before.count);
    expect(auditAfter.count).toBe(auditBefore.count);
  });

  it("lets the invitation keep the design's own colours and takes a palette of its own in every package", async () => {
    const put = (palette_id: string) =>
      invitationRoute.PUT(
        new NextRequest("http://localhost/api/couple/invitation", {
          method: "PUT",
          headers: { "x-couple-event-id": eventId, "content-type": "application/json" },
          body: JSON.stringify({ template_id: "classic-minimal", message: null, font_id: null, palette_id }),
        }),
        { params: Promise.resolve({}) } as never,
      );
    expect((await put("design")).status).toBe(200);
    const { data } = await admin.from("event_invitations").select("palette_id").eq("event_id", eventId).single();
    expect(data!.palette_id).toBe("design");
    // A palette of its own needs no package feature (0231).
    expect((await put("burgundy")).status).toBe(200);
  });
});
