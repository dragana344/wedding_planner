import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { createClient } from "@supabase/supabase-js";
import { NextRequest } from "next/server";
import * as invitationRoute from "@/app/api/couple/invitation/route";

// 0222: the couple's font and palette for the invitation. NULL is the
// template's own; the shape is bounded; a change moves updated_at (0202) so a
// stale save of the design is still refused.

const admin = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false } });
let planId: string;
let venueId: string;
let eventId: string;

beforeAll(async () => {
  planId = (await admin.from("plans").insert({ name: `Style ${Date.now()}` }).select("id").single()).data!.id;
  await admin.from("plan_features").insert([
    { plan_id: planId, feature_key: "invitation", enabled: true },
    { plan_id: planId, feature_key: "max_active_events", enabled: true },
  ]);
  venueId = (await admin.from("venues").insert({ name: "Style Venue", plan_id: planId }).select("id").single()).data!.id;
  eventId = (await admin.from("events").insert({ venue_id: venueId, couple_names: "S & S", event_date: "2028-05-01" }).select("id").single()).data!.id;
});

afterAll(async () => {
  await admin.from("venues").delete().eq("id", venueId);
  await admin.from("plans").delete().eq("id", planId);
});

describe("0222: invitation font and palette", () => {
  it("starts as the template's own (null) and stores a choice", async () => {
    const { data: created, error } = await admin
      .from("event_invitations")
      .insert({ event_id: eventId, template_id: "classic-minimal", public_slug: `sty${Date.now().toString(36)}` })
      .select("font_id, palette_id, updated_at")
      .single();
    expect(error).toBeNull();
    expect(created).toMatchObject({ font_id: null, palette_id: null });

    const { data: saved, error: saveError } = await admin
      .from("event_invitations")
      .update({ font_id: "serif", palette_id: "sage" })
      .eq("event_id", eventId)
      .select("font_id, palette_id, updated_at")
      .single();
    expect(saveError).toBeNull();
    expect(saved).toMatchObject({ font_id: "serif", palette_id: "sage" });
    // The choice is a change of the design: it moves the version a stale save is checked against.
    expect(saved!.updated_at).not.toBe(created!.updated_at);
  });

  it("refuses an id that is not a short slug", async () => {
    for (const patch of [{ font_id: "Bad Font!" }, { palette_id: "x".repeat(33) }, { font_id: "" }]) {
      const { error } = await admin.from("event_invitations").update(patch).eq("event_id", eventId);
      expect(error, JSON.stringify(patch)).not.toBeNull();
    }
  });

  it("goes back to the template's own with null", async () => {
    const { error } = await admin.from("event_invitations").update({ font_id: null, palette_id: null }).eq("event_id", eventId);
    expect(error).toBeNull();
    const { data } = await admin.from("event_invitations").select("font_id, palette_id").eq("event_id", eventId).single();
    expect(data).toEqual({ font_id: null, palette_id: null });
  });
});

// 0231: font and palette are open to every package (the 0224 feature is gone).
describe("0231: every package can change the invitation's font and palette", () => {
  let plan: string;
  let venue: string;
  let event: string;

  const put = (body: unknown) =>
    invitationRoute.PUT(
      new NextRequest("http://localhost/api/couple/invitation", {
        method: "PUT",
        headers: { "x-couple-event-id": event, "content-type": "application/json" },
        body: JSON.stringify(body),
      }),
      { params: Promise.resolve({}) } as never,
    );

  beforeAll(async () => {
    // The leanest package: the invitation itself and nothing extra.
    plan = (await admin.from("plans").insert({ name: `Style open ${Date.now()}` }).select("id").single()).data!.id;
    await admin.from("plan_features").insert([
      { plan_id: plan, feature_key: "invitation", enabled: true },
      { plan_id: plan, feature_key: "max_active_events", enabled: true },
      { plan_id: plan, feature_key: "invitation_all_templates", enabled: false },
    ]);
    venue = (await admin.from("venues").insert({ name: "Style open venue", plan_id: plan }).select("id").single()).data!.id;
    event = (await admin.from("events").insert({ venue_id: venue, couple_names: "G & G", event_date: "2099-05-01" }).select("id").single()).data!.id;
  });
  afterAll(async () => {
    await admin.from("venues").delete().eq("id", venue);
    await admin.from("plans").delete().eq("id", plan);
  });

  it("saves a font and a palette, changes them and goes back to the template's own", async () => {
    for (const [font_id, palette_id] of [["serif", "sage"], ["hand", "burgundy"], [null, null]]) {
      const res = await put({ template_id: "classic-minimal", message: null, font_id, palette_id });
      expect(res.status, `${font_id}/${palette_id}`).toBe(200);
      expect(await res.json()).toMatchObject({ font_id, palette_id });
    }
  });

  it("the key is no longer accepted by the database", async () => {
    const { error } = await admin.from("event_feature_overrides").insert({ event_id: event, feature_key: "invitation_style", enabled: false });
    expect(error?.code).toBe("23514");
  });
});
