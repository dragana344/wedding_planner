// @vitest-environment node
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createClient } from "@supabase/supabase-js";
import type { ReactElement, ReactNode } from "react";
import { COUPLE_ACCESS_PHASE_HEADER, COUPLE_VENUE_READ_ONLY_HEADER } from "@/lib/couple/access";

// T0.8: opening a couple page never writes after the event or while the venue
// is read-only, and the printed pages respect the event's package.

let requestHeaders: Record<string, string> = {};
vi.mock("next/headers", () => ({ headers: async () => new Headers(requestHeaders), cookies: async () => ({ get: () => undefined, getAll: () => [] }) }));
vi.mock("@/components/couple/AlbumQrPrint", () => ({ AlbumQrPrint: function AlbumQrPrint() { return null; } }));
vi.mock("@/components/couple/AlbumClient", () => ({ AlbumClient: function AlbumClient() { return null; } }));
vi.mock("@/components/venue/dashboard/EventSeatingPage", () => ({ EventSeatingPage: function EventSeatingPage() { return null; } }));
vi.mock("@/components/seating/print/PrintPlan", () => ({ PrintPlan: function PrintPlan() { return null; } }));
vi.mock("@/components/seating/print/TableQrCards", () => ({ TableQrCards: function TableQrCards() { return null; } }));
vi.mock("@/components/seating/print/font", () => ({ printSerif: { variable: "" } }));

import AlbumPage from "@/app/couple/(protected)/album/page";
import AlbumQrPage from "@/app/couple/(protected)/album/qr/page";
import SeatingPage from "@/app/couple/(protected)/seating/[roomId]/page";
import SeatingPrintPage from "@/app/couple/(protected)/seating/print/page";

const admin = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false } });
let venueId: string;
let roomId: string;
let eventId: string;

/** The first element of a component with this name in a rendered page. */
function find(node: ReactNode, name: string): ReactElement<Record<string, unknown>> | null {
  if (Array.isArray(node)) {
    for (const child of node) {
      const hit = find(child, name);
      if (hit) return hit;
    }
    return null;
  }
  if (!node || typeof node !== "object" || !("props" in node)) return null;
  const el = node as ReactElement<Record<string, unknown>>;
  if (typeof el.type === "function" && el.type.name === name) return el;
  return find(el.props.children as ReactNode, name);
}

/** Everything opening a page could write. */
async function stored() {
  const [albums, rooms, layout, event] = await Promise.all([
    admin.from("event_albums").select("*").eq("event_id", eventId),
    admin.from("event_rooms").select("*").eq("event_id", eventId),
    admin.from("event_layout_elements").select("id").eq("event_id", eventId),
    admin.from("events").select("seating_draft, seating_history, seating_rev").eq("id", eventId).single(),
  ]);
  for (const r of [albums, rooms, layout, event]) if (r.error) throw r.error;
  return { albums: albums.data, rooms: rooms.data, layout: layout.data, event: event.data };
}

const asCouple = (extra: Record<string, string> = {}) => {
  requestHeaders = { "x-couple-event-id": eventId, host: "localhost:3000", ...extra };
};
const setFeature = async (feature_key: string, enabled: boolean) => {
  const { error } = await admin.from("event_feature_overrides").upsert({ event_id: eventId, feature_key, enabled });
  if (error) throw error;
};
const noParams = { searchParams: Promise.resolve({}) };
const room = () => ({ params: Promise.resolve({ roomId }) });

beforeAll(async () => {
  venueId = (await admin.from("venues").insert({ name: "Read Only Pages" }).select("id").single()).data!.id;
  roomId = (await admin.from("rooms").insert({ venue_id: venueId, name: "Сала" }).select("id").single()).data!.id;
  const { error } = await admin.from("room_layout_elements").insert({ room_id: roomId, element_type: "stage", x_cm: 10, y_cm: 10, width_cm: 100, length_cm: 100 });
  if (error) throw error;
}, 60_000);

beforeEach(async () => {
  if (eventId) await admin.from("events").delete().eq("id", eventId);
  const { data, error } = await admin.from("events").insert({ venue_id: venueId, couple_names: "Ана и Марко", event_date: "2027-06-12" }).select("id").single();
  if (error) throw error;
  eventId = data.id;
  await admin.from("event_rooms").insert({ event_id: eventId, room_id: roomId });
  for (const key of ["seating", "print_qr", "photo_album"]) await setFeature(key, true);
  asCouple();
});

afterAll(async () => {
  await admin.from("venues").delete().eq("id", venueId);
});

describe.each([
  ["after the event", { [COUPLE_ACCESS_PHASE_HEADER]: "memories" }],
  ["while the venue is read-only", { [COUPLE_VENUE_READ_ONLY_HEADER]: "1" }],
])("couple pages %s", (_name, extra) => {
  it("write nothing and show a view-only plan", async () => {
    asCouple(extra);
    const before = await stored();
    const album = find(await AlbumPage(), "AlbumClient");
    const qr = await AlbumQrPage(noParams);
    const seating = find(await SeatingPage(room()), "EventSeatingPage");
    const print = find(await SeatingPrintPage(noParams), "PrintPlan");
    expect(await stored()).toEqual(before);

    expect(album?.props.guestPath).toBeNull();
    expect(find(qr, "AlbumQrPrint")).toBeNull();
    expect(seating?.props.viewOnly).toBe(true);
    expect(seating?.props.initialLayoutElements).toEqual([expect.objectContaining({ element_type: "stage" })]);
    expect((print?.props.rooms as { items: unknown[] }[])[0].items).toHaveLength(1);
  });

  it("still show the album link the guests already have", async () => {
    await admin.from("event_albums").insert({ event_id: eventId, public_token: `t${eventId.replaceAll("-", "").slice(0, 23)}` });
    asCouple(extra);
    expect(find(await AlbumPage(), "AlbumClient")?.props.guestPath).toMatch(/^\/e\/t/);
    expect(find(await AlbumQrPage(noParams), "AlbumQrPrint")).not.toBeNull();
  });
});

describe("couple pages while planning", () => {
  it("open the album and the editor", async () => {
    expect(find(await AlbumPage(), "AlbumClient")?.props).toMatchObject({ guestPath: expect.stringMatching(/^\/e\/.{24}$/), canPrintQr: true });
    expect(find(await AlbumQrPage(noParams), "AlbumQrPrint")).not.toBeNull();
    expect(find(await SeatingPage(room()), "EventSeatingPage")?.props.viewOnly).toBeUndefined();
  });

  it("show no QR cards, and create no album for them, without print_qr", async () => {
    await setFeature("print_qr", false);
    const page = await AlbumQrPage(noParams);
    expect(find(page, "AlbumQrPrint")).toBeNull();
    expect(find(page, "LockedBanner")?.props).toMatchObject({ message: "Печатењето QR картички не е вклучено во вашиот пакет.", readable: false });
    expect((await stored()).albums).toEqual([]);
    expect(find(await AlbumPage(), "AlbumClient")?.props.canPrintQr).toBe(false);
  });

  it("without the album in the package make no guest link, and the QR page leaves the notice to the shell", async () => {
    await setFeature("photo_album", false);
    await setFeature("print_qr", false);
    expect(find(await AlbumPage(), "AlbumClient")?.props.guestPath).toBeNull();
    const page = await AlbumQrPage(noParams);
    expect(find(page, "AlbumQrPrint")).toBeNull();
    // The shell already shows it above every page of a locked section.
    expect(find(page, "LockedBanner")).toBeNull();
    expect((await stored()).albums).toEqual([]);
  });

  it("print no plan without the seating feature or for a mini-event, and open the editor view-only", async () => {
    await setFeature("seating", false);
    const before = await stored();
    for (const view of ["", "qr"]) {
      const page = await SeatingPrintPage({ searchParams: Promise.resolve({ view }) });
      // A page like the others, with its title and the way back, not a bare notice; there is no plan on it to read.
      expect(find(page, "LockedBanner")?.props).toMatchObject({ message: "Планот на салата не е вклучен во вашиот пакет.", readable: false });
      expect(find(page, "CoupleHeader")).not.toBeNull();
    }
    expect(find(await SeatingPage(room()), "EventSeatingPage")?.props.viewOnly).toBe(true);
    expect(await stored()).toEqual(before);

    await setFeature("seating", true);
    await admin.from("events").update({ seating_mode: "mini" }).eq("id", eventId);
    await expect(SeatingPrintPage(noParams)).rejects.toThrow();
  });
});
