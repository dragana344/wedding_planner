import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { randomUUID } from "crypto";
import { createClient } from "@supabase/supabase-js";
import { couplePrintData, venuePrintData } from "@/lib/seating/print-data";

// S3 task 9: data behind the printed plan and the per-table QR cards — the
// venue prints the confirmed layout, the couple their own draft.

const admin = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, {
  auth: { persistSession: false },
});
const RUN = `print-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

let venueId: string;
let roomId: string;
let eventId: string;
let tableTypeId: string;

async function must<T>(q: PromiseLike<{ data: T; error: { message: string } | null }>): Promise<NonNullable<T>> {
  const { data, error } = await q;
  if (error) throw new Error(error.message);
  return data as NonNullable<T>;
}

beforeAll(async () => {
  venueId = (await must(admin.from("venues").insert({ name: `${RUN} Leona` }).select("id").single())).id;
  roomId = (await must(admin.from("rooms").insert({ venue_id: venueId, name: "Голема сала", width_cm: 3000, height_cm: 2000 }).select("id").single())).id;
  tableTypeId = (await must(
    admin.from("table_types").insert({ room_id: roomId, name: "R10", shape: "round", seats: 10, width_cm: 180, length_cm: 180, quantity: 9 }).select("id").single(),
  )).id;
  eventId = (await must(
    admin.from("events").insert({ venue_id: venueId, couple_names: "Ана & Марко", event_date: "2027-06-12" }).select("id").single(),
  )).id;
  await must(admin.from("event_rooms").insert({ event_id: eventId, room_id: roomId, layout_initialized_at: new Date().toISOString() }));
  // One by one, as the editor places them: numbering follows placement order.
  for (const el of [
    { element_type: "table", table_type_id: tableTypeId, x_cm: 100, y_cm: 100, width_cm: 180, length_cm: 180 },
    { element_type: "table", table_type_id: tableTypeId, x_cm: 400, y_cm: 100, width_cm: 180, length_cm: 180, label: "Кумови" },
    { element_type: "dance_floor", x_cm: 1000, y_cm: 600, width_cm: 900, length_cm: 900 },
  ]) {
    await must(admin.from("event_layout_elements").insert({ event_id: eventId, room_id: roomId, ...el }));
  }
  await must(admin.from("event_invitations").insert({ event_id: eventId, template_id: "classic", public_slug: `${RUN}-slug` }));
}, 60_000);

afterAll(async () => {
  await admin.from("venues").delete().eq("id", venueId);
});

describe("print data", () => {
  it("venue: the confirmed layout, names, date, and one QR card per table to the invitation", async () => {
    const data = await venuePrintData(admin, eventId, "https://kadesum.mk");
    expect(data.title).toBe("Ана & Марко");
    expect(data.subtitle).toBe(`12 јуни 2027 · ${RUN} Leona`);
    expect(data.rooms).toHaveLength(1);
    // The restaurant finds a table by its number: the couple's own label ("Кумови") on table 2 is not drawn.
    expect(data.rooms[0].items.map((i) => i.text).sort()).toEqual(["", "1", "2"]);
    expect(data.cards.map((c) => c.title)).toEqual(["Маса 1", "Кумови"]);
    expect(data.cards[0].svg.startsWith("<svg")).toBe(true);
    expect(data.qrTarget).toBe(`https://kadesum.mk/invite/${RUN}-slug#kade-sedam`);
  });

  it("couple: their own draft, not the confirmed layout", async () => {
    const draftId = randomUUID();
    await must(admin.from("events").update({
      seating_draft: {
        [roomId]: [{
          id: draftId, event_id: eventId, room_id: roomId, element_type: "table", table_type_id: tableTypeId,
          x_cm: 50, y_cm: 50, width_cm: 180, length_cm: 180, rotation_deg: 0, label: null, table_role: "guest",
        }],
      },
    }).eq("id", eventId));
    const data = await couplePrintData(eventId, "https://kadesum.mk");
    expect(data.rooms[0].items.map((i) => i.id)).toEqual([draftId]);
    expect(data.cards).toHaveLength(1);
  });

  it("gives no QR cards when the event's plan has no \"Печатење QR кодови\" (print_qr), and says so", async () => {
    await must(admin.from("events").update({ seating_draft: {} }).eq("id", eventId)); // the confirmed layout, as the venue prints it
    await must(admin.from("event_feature_overrides").upsert({ event_id: eventId, feature_key: "print_qr", enabled: false }));
    const locked = await venuePrintData(admin, eventId, "https://kadesum.mk");
    expect(locked.qrLocked).toBe(true);
    expect(locked.cards).toEqual([]);
    expect(locked.rooms[0].items.length).toBeGreaterThan(0); // the plan itself stays printable

    await must(admin.from("event_feature_overrides").upsert({ event_id: eventId, feature_key: "print_qr", enabled: true }));
    const open = await venuePrintData(admin, eventId, "https://kadesum.mk");
    expect(open.qrLocked).toBe(false);
    expect(open.cards.length).toBeGreaterThan(0);
  });

  it("Project C: flags a table whose seated guests aren't all on the same menu, and leaves a single-menu table unflagged", async () => {
    await must(admin.from("events").update({ seating_draft: {} }).eq("id", eventId));
    const { data: layout } = await admin.from("event_layout_elements").select("id, x_cm").eq("event_id", eventId).eq("element_type", "table");
    const [tableA, tableB] = layout!.sort((a, b) => a.x_cm - b.x_cm);

    const classic = await must(admin.from("menu_templates").insert({ venue_id: venueId, name: "Класично" }).select("id").single());
    const posno = await must(admin.from("menu_templates").insert({ venue_id: venueId, name: "Посно" }).select("id").single());
    await must(admin.from("event_menu_templates").insert([
      { event_id: eventId, menu_template_id: classic.id },
      { event_id: eventId, menu_template_id: posno.id },
    ]));

    // Table A: a party of 4, split 3 classic / 1 posno — mixed, worth flagging.
    const partyA = await must(admin.from("event_guests").insert({ event_id: eventId, full_name: "Семејство А", party_size: 4, rsvp_status: "confirmed" }).select("id").single());
    await must(admin.from("event_guest_menu_counts").insert([
      { guest_id: partyA.id, menu_template_id: classic.id, count: 3 },
      { guest_id: partyA.id, menu_template_id: posno.id, count: 1 },
    ]));
    await must(admin.from("event_seat_assignments").insert({ event_id: eventId, room_id: roomId, layout_element_id: tableA.id, seat_number: 1, guest_id: partyA.id }));

    // Table B: a party entirely on one menu — not worth flagging.
    const partyB = await must(admin.from("event_guests").insert({ event_id: eventId, full_name: "Семејство Б", party_size: 2, rsvp_status: "confirmed" }).select("id").single());
    await must(admin.from("event_guest_menu_counts").insert({ guest_id: partyB.id, menu_template_id: classic.id, count: 2 }));
    await must(admin.from("event_seat_assignments").insert({ event_id: eventId, room_id: roomId, layout_element_id: tableB.id, seat_number: 1, guest_id: partyB.id }));
    // 0181: a declined guest still seated there keeps their posno choice, but eats nothing — no note.
    const declined = await must(admin.from("event_guests").insert({ event_id: eventId, full_name: "Одбиен", party_size: 1, rsvp_status: "declined" }).select("id").single());
    await must(admin.from("event_guest_menu_counts").insert({ guest_id: declined.id, menu_template_id: posno.id, count: 1 }));
    await must(admin.from("event_seat_assignments").insert({ event_id: eventId, room_id: roomId, layout_element_id: tableB.id, seat_number: 2, guest_id: declined.id }));

    const data = await venuePrintData(admin, eventId, "https://kadesum.mk");
    const byId = Object.fromEntries(data.rooms[0].items.map((i) => [i.id, i]));
    expect(byId[tableA.id].menuNote).toBe("Класично 3, Посно 1");
    expect(byId[tableB.id].menuNote).toBeUndefined();
  });

  it("the venue's plan data carries no guest name at all (the seat list is never read)", async () => {
    const data = await venuePrintData(admin, eventId, "https://kadesum.mk");
    const json = JSON.stringify(data);
    for (const name of ["Семејство А", "Семејство Б", "Одбиен", "Семејство"]) expect(json).not.toContain(name);
    // Control: the check can fail — the names are in the database.
    const { data: guests } = await admin.from("event_guests").select("full_name").eq("event_id", eventId);
    expect(guests!.some((g) => JSON.stringify({ g }).includes("Семејство"))).toBe(true);
  });
});
