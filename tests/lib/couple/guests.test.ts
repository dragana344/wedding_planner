// @vitest-environment node
import { describe, it, expect } from "vitest";
import { randomUUID } from "crypto";
import { createClient } from "@supabase/supabase-js";
import { NextRequest } from "next/server";
import { listGuests, addGuest, updateGuest, updateGuestStatus, updateGuestSide, deleteGuest, getGuestStats, getGuestSeat, listGuestSeats, importGuests, setGuestMenuCounts, setGroupAttendance } from "@/lib/couple/guests";
import { isGuestDone } from "@/lib/couple/guest-menus";
import { guestsToCsv } from "@/lib/couple/guest-csv";
import * as guestRoute from "@/app/api/couple/guests/[id]/route";

const admin = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!
);

describe("lib/couple/guests", () => {
  it("adds, lists, updates details, updates status, computes stats, and deletes", async () => {
    const { data: venue } = await admin.from("venues").insert({ name: "Guests Test Venue" }).select().single();
    const { data: event } = await admin
      .from("events")
      .insert({ venue_id: venue!.id, couple_names: "Guests Couple", event_date: "2027-04-01" })
      .select()
      .single();

    const a = await addGuest(event!.id, { full_name: "Ана Петровска", phone: "070111222", email: "ana@example.mk", party_size: 2, notes: null, side: "bride" });
    const b = await addGuest(event!.id, { full_name: "Марко Стојановски", phone: null, party_size: 1, notes: "алергија на јаткасти плодови", side: "groom" });
    expect(a.rsvp_status).toBe("pending");
    expect(a.side).toBe("bride");

    const listed = await listGuests(event!.id);
    expect(listed).toHaveLength(2);
    // Everything the couple's list and detail panel show (A7).
    expect(listed[0]).toMatchObject({ email: "ana@example.mk", children_count: 0, menu_counts: {}, allergies: null, rsvp_comment: null, invitation_sent_at: null, invitation_channel: null });
    expect(listed[0].invite_token).toMatch(/^[A-Za-z0-9_-]{22,}$/);

    const updated = await updateGuest(event!.id, a.id, { full_name: "Ана Петровска-Илиевска", phone: a.phone, party_size: 3, notes: null, side: "bride" });
    expect(updated.party_size).toBe(3);

    const movedToGroom = await updateGuestSide(event!.id, a.id, "groom");
    expect(movedToGroom.side).toBe("groom");

    await updateGuestStatus(event!.id, a.id, "confirmed");
    await updateGuestStatus(event!.id, b.id, "declined");

    const stats = await getGuestStats(event!.id);
    expect(stats).toMatchObject({ total: 2, confirmed: 1, declined: 1, pending: 0, invited: 0, later: 0, totalAttending: 3 });

    await deleteGuest(event!.id, b.id);
    expect(await listGuests(event!.id)).toHaveLength(1);

    await admin.from("venues").delete().eq("id", venue!.id);
  });

  async function eventWithMenus(venueName: string, menuNames: string[]) {
    const { data: venue } = await admin.from("venues").insert({ name: venueName }).select().single();
    const { data: event } = await admin.from("events").insert({ venue_id: venue!.id, couple_names: "M", event_date: "2027-04-04" }).select().single();
    const ids: string[] = [];
    for (const name of menuNames) {
      const { data: t } = await admin.from("menu_templates").insert({ venue_id: venue!.id, name }).select().single();
      await admin.from("event_menu_templates").insert({ event_id: event!.id, menu_template_id: t!.id });
      ids.push(t!.id);
    }
    return { venueId: venue!.id as string, eventId: event!.id as string, ids };
  }

  async function patch(eventId: string, guestId: string, body: unknown) {
    const headers: Record<string, string> = { "x-couple-event-id": eventId, "content-type": "application/json" };
    const res = await guestRoute.PATCH(
      new NextRequest(`http://localhost/api/couple/guests/${guestId}`, { method: "PATCH", headers, body: JSON.stringify(body) }),
      { params: Promise.resolve({ id: guestId }) },
    );
    return { status: res.status, json: await res.json() };
  }

  it("stats totals per menu and lists not-done guests by name", async () => {
    const { venueId, eventId, ids } = await eventWithMenus("Guests Summary Venue", ["Класично", "Посно"]);
    const [classic, posno] = ids;
    await admin.from("event_guests").insert([
      { event_id: eventId, full_name: "A", rsvp_status: "confirmed", party_size: 4, children_count: 1, invitation_sent_at: "2027-01-01T10:00:00Z", invitation_channel: "viber" },
      { event_id: eventId, full_name: "B", rsvp_status: "confirmed", party_size: 2, invitation_sent_at: "2027-01-01T10:00:00Z", invitation_channel: "link" },
      { event_id: eventId, full_name: "C", rsvp_status: "confirmed", party_size: 1 },
      { event_id: eventId, full_name: "D", rsvp_status: "declined", party_size: 1 },
      { event_id: eventId, full_name: "Б-покана", rsvp_status: "invited", party_size: 1 },
    ], { defaultToNull: false });
    const guests = await listGuests(eventId);
    const byName = (n: string) => guests.find((g) => g.full_name === n)!;
    await setGuestMenuCounts(eventId, byName("A").id, { [classic]: 3, [posno]: 1 });
    await setGuestMenuCounts(eventId, byName("B").id, { [posno]: 2 });

    // C has a stale partial choice: confirmed but not done, so excluded from totals.
    await admin.from("event_guest_menu_counts").insert({ guest_id: byName("C").id, menu_template_id: classic, count: 1 });
    await admin.from("event_guests").update({ party_size: 3 }).eq("id", byName("C").id);

    // A split their party across both menus, and wrote an allergy note: it should show under both.
    await admin.from("event_guests").update({ allergies: "без лушпести мекотели" }).eq("id", byName("A").id);

    const stats = await getGuestStats(eventId);
    expect(stats).toMatchObject({ total: 5, confirmed: 3, totalAttending: 9, childrenAttending: 1, invitationsSent: 2 });
    expect(stats.menus).toEqual([
      { id: classic, name: "Класично", count: 3 },
      { id: posno, name: "Посно", count: 3 },
    ]);
    // C confirmed without counts, and the invited guest; A and B are done, D declined.
    expect(stats.notDone.map((g) => g.full_name)).toEqual(["Б-покана", "C"]);
    expect(stats.allergyNotes).toEqual([
      { menuId: classic, menuName: "Класично", notes: [{ guestId: byName("A").id, guestName: "A", text: "без лушпести мекотели" }] },
      { menuId: posno, menuName: "Посно", notes: [{ guestId: byName("A").id, guestName: "A", text: "без лушпести мекотели" }] },
    ]);

    await admin.from("venues").delete().eq("id", venueId);
  });

  it("a status change for another event's guest leaves that guest untouched", async () => {
    const a = await eventWithMenus("Guests Cross A", ["Класично", "Посно"]);
    const b = await eventWithMenus("Guests Cross B", ["Класично", "Посно"]);
    const guest = await addGuest(b.eventId, { full_name: "Туѓ", phone: null, party_size: 2, notes: null, side: null });
    await updateGuestStatus(b.eventId, guest.id, "confirmed");
    await setGuestMenuCounts(b.eventId, guest.id, { [b.ids[0]]: 2 });

    await expect(updateGuestStatus(a.eventId, guest.id, "declined")).rejects.toThrow("Гостинот не е пронајден.");
    const res = await patch(a.eventId, guest.id, { type: "status", rsvp_status: "declined" });
    expect(res.status).toBe(400);
    const [after] = await listGuests(b.eventId);
    expect(after.rsvp_status).toBe("confirmed");
    expect(after.menu_counts).toEqual({ [b.ids[0]]: 2 });
    await admin.from("venues").delete().eq("id", a.venueId);
    await admin.from("venues").delete().eq("id", b.venueId);
  });

  it("with one menu every confirmed guest's party counts toward it", async () => {
    const { venueId, eventId, ids } = await eventWithMenus("Guests One Menu Venue", ["Единствено"]);
    await admin.from("event_guests").insert([
      { event_id: eventId, full_name: "A", rsvp_status: "confirmed", party_size: 3, allergies: "вегетаријанец" },
      { event_id: eventId, full_name: "D", rsvp_status: "declined", party_size: 2 },
    ], { defaultToNull: false });
    const stats = await getGuestStats(eventId);
    expect(stats.menus).toEqual([{ id: ids[0], name: "Единствено", count: 3 }]);
    expect(stats.notDone).toEqual([]);
    // One menu: no choice needed, so A's note counts toward it without any event_guest_menu_counts row.
    const a = (await listGuests(eventId)).find((g) => g.full_name === "A")!;
    expect(stats.allergyNotes).toEqual([{ menuId: ids[0], menuName: "Единствено", notes: [{ guestId: a.id, guestName: "A", text: "вегетаријанец" }] }]);

    // CSV: one column per menu, the party size for confirmed guests.
    const csv = guestsToCsv(await listGuests(eventId), stats.menus);
    expect(csv).toContain("Единствено");
    await admin.from("venues").delete().eq("id", venueId);
  });

  it("guest whose party size changed is not done", async () => {
    const { venueId, eventId, ids } = await eventWithMenus("Guests Party Venue", ["Класично", "Посно"]);
    const guest = await addGuest(eventId, { full_name: "Ана", phone: null, party_size: 2, notes: null, side: null });
    await updateGuestStatus(eventId, guest.id, "confirmed");
    await setGuestMenuCounts(eventId, guest.id, { [ids[0]]: 1, [ids[1]]: 1 });
    let [g] = await listGuests(eventId);
    expect(g.menu_counts).toEqual({ [ids[0]]: 1, [ids[1]]: 1 });
    expect(isGuestDone(g, ids)).toBe(true);

    g = await updateGuest(eventId, guest.id, { full_name: "Ана", phone: null, party_size: 3, notes: null, side: null });
    expect(isGuestDone(g, ids)).toBe(false);
    await admin.from("venues").delete().eq("id", venueId);
  });

  it("adding a second menu makes earlier confirmations not done", async () => {
    const { venueId, eventId, ids } = await eventWithMenus("Guests Second Menu Venue", ["Класично"]);
    const guest = await addGuest(eventId, { full_name: "Ана", phone: null, party_size: 2, notes: null, side: null });
    await updateGuestStatus(eventId, guest.id, "confirmed");
    expect(isGuestDone((await listGuests(eventId))[0], ids)).toBe(true);

    const { data: t } = await admin.from("menu_templates").insert({ venue_id: venueId, name: "Посно" }).select().single();
    await admin.from("event_menu_templates").insert({ event_id: eventId, menu_template_id: t!.id });
    expect(isGuestDone((await listGuests(eventId))[0], [...ids, t!.id])).toBe(false);
    expect((await getGuestStats(eventId)).notDone.map((g) => g.full_name)).toEqual(["Ана"]);
    await admin.from("venues").delete().eq("id", venueId);
  });

  it("declined guests are done and never counted — their choice is kept for a later yes (0181)", async () => {
    const { venueId, eventId, ids } = await eventWithMenus("Guests Declined Venue", ["Класично", "Посно"]);
    const guest = await addGuest(eventId, { full_name: "Ана", phone: null, party_size: 2, notes: null, side: null });
    await updateGuestStatus(eventId, guest.id, "confirmed");
    await setGuestMenuCounts(eventId, guest.id, { [ids[0]]: 2 });
    expect((await getGuestStats(eventId)).menus.map((m) => m.count)).toEqual([2, 0]);

    const declined = await updateGuestStatus(eventId, guest.id, "declined");
    expect(declined.menu_counts).toEqual({ [ids[0]]: 2 });
    expect(isGuestDone(declined, ids)).toBe(true);
    const stats = await getGuestStats(eventId);
    expect(stats.menus.map((m) => m.count)).toEqual([0, 0]);
    expect(stats.notDone).toEqual([]);

    // Confirmed again with the same party: the kept split counts again, nothing to choose.
    const again = await updateGuestStatus(eventId, guest.id, "confirmed");
    expect(isGuestDone(again, ids)).toBe(true);
    expect((await getGuestStats(eventId)).menus.map((m) => m.count)).toEqual([2, 0]);
    await admin.from("venues").delete().eq("id", venueId);
  });

  it("couple sets a guest's counts; wrong sum is a 400 with the Macedonian message", async () => {
    const { venueId, eventId, ids } = await eventWithMenus("Guests Route Venue", ["Класично", "Посно"]);
    const mine = await addGuest(eventId, { full_name: "Моја", phone: null, party_size: 4, notes: null, side: "bride" });
    const theirs = await addGuest(eventId, { full_name: "Нивна", phone: null, party_size: 2, notes: null, side: "groom" });
    await updateGuestStatus(eventId, mine.id, "confirmed");
    await updateGuestStatus(eventId, theirs.id, "confirmed");

    const ok = await patch(eventId, mine.id, { type: "menus", counts: { [ids[0]]: 3, [ids[1]]: 1 } });
    expect(ok.status).toBe(200);
    expect(ok.json.menu_counts).toEqual({ [ids[0]]: 3, [ids[1]]: 1 });

    const wrong = await patch(eventId, mine.id, { type: "menus", counts: { [ids[0]]: 1 } });
    expect(wrong).toEqual({ status: 400, json: { error: "Изберете мени за сите 4 лица." } });
    // A refused save changes nothing.
    expect((await listGuests(eventId)).find((g) => g.id === mine.id)!.menu_counts).toEqual({ [ids[0]]: 3, [ids[1]]: 1 });

    // Both organizers see and manage every guest, whichever side the guest is on.
    const other = await patch(eventId, theirs.id, { type: "menus", counts: { [ids[0]]: 2 } });
    expect(other.status).toBe(200);

    const pending = await addGuest(eventId, { full_name: "Не", phone: null, party_size: 1, notes: null, side: "bride" });
    expect(await patch(eventId, pending.id, { type: "menus", counts: { [ids[0]]: 1 } })).toEqual({
      status: 400,
      json: { error: "Гостинот не е потврден." },
    });
    await admin.from("venues").delete().eq("id", venueId);
  });

  it("reads a guest's table and seat when seating provides it, and nothing for another event's guest", async () => {
    const { data: venue } = await admin.from("venues").insert({ name: "Guests Seat Venue" }).select().single();
    const { data: event } = await admin.from("events").insert({ venue_id: venue!.id, couple_names: "T", event_date: "2027-04-05" }).select().single();
    const guest = await addGuest(event!.id, { full_name: "Без маса", phone: null, party_size: 1, notes: null, side: null });

    expect(await getGuestSeat(event!.id, guest.id)).toBeNull();
    await expect(getGuestSeat(randomUUID(), guest.id)).resolves.toBeNull();

    await admin.from("venues").delete().eq("id", venue!.id);
  });

  it("counts guests who will answer later (A2)", async () => {
    const { data: venue } = await admin.from("venues").insert({ name: "Guests Later Venue" }).select().single();
    const { data: event } = await admin.from("events").insert({ venue_id: venue!.id, couple_names: "L", event_date: "2027-04-03" }).select().single();
    const guest = await addGuest(event!.id, { full_name: "Подоцна", phone: null, party_size: 2, notes: null, side: null });

    expect((await updateGuestStatus(event!.id, guest.id, "later")).rsvp_status).toBe("later");
    expect(await getGuestStats(event!.id)).toMatchObject({ total: 1, later: 1, totalAttending: 0 });

    await admin.from("venues").delete().eq("id", venue!.id);
  });

  it("rejects an invalid rsvp_status at the database level", async () => {
    const { data: venue } = await admin.from("venues").insert({ name: "Guests Invalid Status Venue" }).select().single();
    const { data: event } = await admin.from("events").insert({ venue_id: venue!.id, couple_names: "C", event_date: "2027-04-02" }).select().single();
    const guest = await addGuest(event!.id, { full_name: "Test", phone: null, party_size: 1, notes: null, side: null });

    await expect(updateGuestStatus(event!.id, guest.id, "not-a-real-status" as never)).rejects.toThrow();

    await admin.from("venues").delete().eq("id", venue!.id);
  });

  it("rejects an invalid side at the database level", async () => {
    const { data: venue } = await admin.from("venues").insert({ name: "Guests Invalid Side Venue" }).select().single();
    const { data: event } = await admin.from("events").insert({ venue_id: venue!.id, couple_names: "C", event_date: "2027-04-05" }).select().single();
    const guest = await addGuest(event!.id, { full_name: "Test", phone: null, party_size: 1, notes: null, side: null });

    await expect(updateGuestSide(event!.id, guest.id, "not-a-real-side" as never)).rejects.toThrow();

    await admin.from("venues").delete().eq("id", venue!.id);
  });

  it("refuses to update or delete a guest belonging to a different event", async () => {
    const { data: venue } = await admin.from("venues").insert({ name: "Guests Scope Venue" }).select().single();
    const { data: eventA } = await admin.from("events").insert({ venue_id: venue!.id, couple_names: "A", event_date: "2027-04-03" }).select().single();
    const { data: eventB } = await admin.from("events").insert({ venue_id: venue!.id, couple_names: "B", event_date: "2027-04-04" }).select().single();

    const guest = await addGuest(eventA!.id, { full_name: "A's guest", phone: null, party_size: 1, notes: null, side: null });
    await expect(updateGuest(eventB!.id, guest.id, { full_name: "hijacked", phone: null, party_size: 1, notes: null, side: null })).rejects.toThrow();
    await expect(updateGuestSide(eventB!.id, guest.id, "bride")).rejects.toThrow();
    await deleteGuest(eventB!.id, guest.id);
    expect(await listGuests(eventA!.id)).toHaveLength(1);

    await admin.from("venues").delete().eq("id", venue!.id);
  });

  it("imports CSV rows, skipping names already on the list (A20)", async () => {
    const { data: venue } = await admin.from("venues").insert({ name: "Guests Import Venue" }).select().single();
    const { data: event } = await admin.from("events").insert({ venue_id: venue!.id, couple_names: "I", event_date: "2027-04-06" }).select().single();
    await addGuest(event!.id, { full_name: "Ана Петровска", phone: null, party_size: 1, notes: null, side: null });

    const result = await importGuests(event!.id, [
      { full_name: "ана петровска ", phone: "070", email: null, side: "bride", party_size: 2 },
      { full_name: "Марко", phone: null, email: "marko@example.mk", side: "groom", party_size: 3 },
      { full_name: "Марко", phone: null, email: null, side: null, party_size: 1 },
    ]);
    // Group D decision 5e: the skipped names come back, as typed in the file.
    expect(result).toEqual({ imported: 1, skipped: 2, skippedNames: ["ана петровска", "Марко"] });

    const guests = await listGuests(event!.id);
    expect(guests.map((g) => g.full_name)).toEqual(["Ана Петровска", "Марко"]);
    expect(guests[1]).toMatchObject({ email: "marko@example.mk", side: "groom", party_size: 3, rsvp_status: "pending" });

    await admin.from("venues").delete().eq("id", venue!.id);
  });

  it("refuses an import that would exceed the guest list limit", async () => {
    const { data: venue } = await admin.from("venues").insert({ name: "Guests Import Limit Venue" }).select().single();
    const { data: event } = await admin.from("events").insert({ venue_id: venue!.id, couple_names: "IL", event_date: "2027-04-07" }).select().single();
    const rows = Array.from({ length: 1001 }, (_, i) => ({ full_name: `Гостин ${i}`, phone: null, email: null, side: null, party_size: 1 }));

    await expect(importGuests(event!.id, rows)).rejects.toThrow("Листата може да има најмногу 1000 гости.");
    expect(await listGuests(event!.id)).toHaveLength(0);

    await admin.from("venues").delete().eq("id", venue!.id);
  });

  it("0209: a guest the couple adds is manual and may carry the answer they chose; imported and link guests are digital; manual guests count in the totals", async () => {
    const { data: venue } = await admin.from("venues").insert({ name: "Guests Manual Venue" }).select().single();
    const { data: event } = await admin.from("events").insert({ venue_id: venue!.id, couple_names: "M", event_date: "2027-04-08" }).select().single();

    const yes = await addGuest(event!.id, { full_name: "Потврден рачно", phone: null, party_size: 3, notes: null, side: null, rsvp_status: "confirmed" });
    const no = await addGuest(event!.id, { full_name: "Одбиен рачно", phone: null, party_size: 2, notes: null, side: null, rsvp_status: "declined" });
    const unknown = await addGuest(event!.id, { full_name: "Непознат рачно", phone: null, party_size: 1, notes: null, side: null });
    expect([yes.added_manually, no.added_manually, unknown.added_manually]).toEqual([true, true, true]);
    expect([yes.rsvp_status, no.rsvp_status, unknown.rsvp_status]).toEqual(["confirmed", "declined", "pending"]);

    await importGuests(event!.id, [{ full_name: "Од датотека", phone: null, email: null, side: null, party_size: 1 }]);
    // A guest created some other way (e.g. through the shared link) is digital by default.
    await admin.from("event_guests").insert({ event_id: event!.id, full_name: "Преку линк", party_size: 1, rsvp_status: "confirmed" });
    const byName = new Map((await listGuests(event!.id)).map((g) => [g.full_name, g.added_manually]));
    expect(byName.get("Од датотека")).toBe(false);
    expect(byName.get("Преку линк")).toBe(false);

    // Editing a manual guest keeps the flag; the manual confirmed guest counts like any other.
    const edited = await updateGuest(event!.id, yes.id, { full_name: "Потврден рачно", phone: null, party_size: 3, notes: "x", side: null });
    expect(edited.added_manually).toBe(true);
    const stats = await getGuestStats(event!.id);
    expect(stats.total).toBe(5);
    expect(stats.confirmed).toBe(2);
    expect(stats.totalAttending).toBe(4); // 3 (manual) + 1 (link)

    await admin.from("venues").delete().eq("id", venue!.id);
  });

  it("lists every seated guest's table and chair in one read (pack D), nobody for an event without a plan", async () => {
    const { data: venue } = await admin.from("venues").insert({ name: "Guests Seats Map Venue" }).select().single();
    const { data: room } = await admin.from("rooms").insert({ venue_id: venue!.id, name: "Сала", width_cm: 3000, height_cm: 2000 }).select().single();
    const { data: type } = await admin.from("table_types").insert({ room_id: room!.id, name: "R10", shape: "round", seats: 10, width_cm: 180, length_cm: 180, quantity: 5 }).select().single();
    const { data: event } = await admin.from("events").insert({ venue_id: venue!.id, couple_names: "S", event_date: "2027-04-09" }).select().single();
    await admin.from("event_rooms").insert({ event_id: event!.id, room_id: room!.id, layout_initialized_at: new Date().toISOString() });
    await admin.from("event_layout_elements").insert({ event_id: event!.id, room_id: room!.id, element_type: "table", table_type_id: type!.id, x_cm: 100, y_cm: 100, width_cm: 180, length_cm: 180 });
    await admin.from("event_layout_elements").insert({ event_id: event!.id, room_id: room!.id, element_type: "table", table_type_id: type!.id, x_cm: 400, y_cm: 100, width_cm: 180, length_cm: 180, label: "Кумови" });
    const { data: tables } = await admin.from("event_layout_elements").select("id, label").eq("event_id", event!.id).eq("element_type", "table").order("created_at");
    const seated = await addGuest(event!.id, { full_name: "Седнат", phone: null, party_size: 2, notes: null, side: null });
    const other = await addGuest(event!.id, { full_name: "Друг", phone: null, party_size: 1, notes: null, side: null });
    await addGuest(event!.id, { full_name: "Без маса", phone: null, party_size: 1, notes: null, side: null });
    await admin.from("event_seat_assignments").insert([
      { event_id: event!.id, room_id: room!.id, layout_element_id: tables![0].id, seat_number: 1, guest_id: seated.id },
      { event_id: event!.id, room_id: room!.id, layout_element_id: tables![0].id, seat_number: 2, guest_id: seated.id },
      { event_id: event!.id, room_id: room!.id, layout_element_id: tables![1].id, seat_number: 4, guest_id: other.id },
      // A name typed straight onto a chair belongs to no guest row.
      { event_id: event!.id, room_id: room!.id, layout_element_id: tables![1].id, seat_number: 5, guest_name: "Баба" },
    ]);

    const map = await listGuestSeats(event!.id);
    expect(map[seated.id]).toEqual([{ table: "Маса 1", seat: 1 }, { table: "Маса 1", seat: 2 }]);
    expect(map[other.id]).toEqual([{ table: "Кумови", seat: 4 }]);
    expect(Object.keys(map)).toHaveLength(2);
    expect(await listGuestSeats(randomUUID())).toEqual({});

    await admin.from("venues").delete().eq("id", venue!.id);
  });

  it("0229: saves the shared side and a normalised group name; a left-out group is unchanged, an empty one clears it", async () => {
    const { data: venue } = await admin.from("venues").insert({ name: "Guests Group Venue" }).select().single();
    const { data: event } = await admin.from("events").insert({ venue_id: venue!.id, couple_names: "G", event_date: "2027-04-10" }).select().single();
    const base = { full_name: "Кум", phone: null, party_size: 2, notes: null, side: "shared" as const };

    const added = await addGuest(event!.id, { ...base, group_name: "  Семејство    Петровски " });
    expect(added).toMatchObject({ side: "shared", group_name: "Семејство Петровски" });

    const kept = await updateGuest(event!.id, added.id, { ...base, party_size: 3 });
    expect(kept.group_name).toBe("Семејство Петровски");
    expect((await updateGuestSide(event!.id, added.id, "shared")).group_name).toBe("Семејство Петровски");
    const cleared = await updateGuest(event!.id, added.id, { ...base, group_name: "   " });
    expect(cleared.group_name).toBeNull();

    await importGuests(event!.id, [{ full_name: "Увезен", phone: null, email: null, side: "shared", party_size: 1, group_name: " Колеги  " }]);
    // listGuests is scoped by event only, not by the signed-in organizer: both organizers read shared guests.
    const listed = await listGuests(event!.id);
    expect(listed.find((g) => g.full_name === "Увезен")).toMatchObject({ side: "shared", group_name: "Колеги" });

    const tooLong = await admin.from("event_guests").update({ group_name: "a".repeat(61) }).eq("id", added.id);
    expect(tooLong.error?.message).toContain("event_guests_group_name_len");

    await admin.from("venues").delete().eq("id", venue!.id);
  });

  it("0229: one answer for a group changes only that group's guests of that event, and moves their version", async () => {
    const { data: venue } = await admin.from("venues").insert({ name: "Guests Group Attendance Venue" }).select().single();
    const events = [];
    for (const name of ["A", "B"]) {
      const { data } = await admin.from("events").insert({ venue_id: venue!.id, couple_names: name, event_date: "2027-04-11" }).select().single();
      events.push(data!.id as string);
    }
    const add = (eventId: string, full_name: string, group_name: string | null) =>
      addGuest(eventId, { full_name, phone: null, party_size: 1, notes: null, side: null, group_name });
    const a = await add(events[0], "Прв", "Петровски");
    const b = await add(events[0], "Втор", "Петровски");
    await add(events[0], "Трет", "Стојановски");
    await add(events[0], "Без група", null);
    await add(events[1], "Друг настан", "Петровски");

    expect(await setGroupAttendance(events[0], "Петровски", "restaurant_only")).toBe(2);
    const mine = await listGuests(events[0]);
    expect(mine.filter((g) => g.attendance === "restaurant_only").map((g) => g.id).sort()).toEqual([a.id, b.id].sort());
    expect(mine.find((g) => g.id === a.id)!.updated_at).not.toBe(a.updated_at);
    expect((await listGuests(events[1]))[0].attendance).toBe("all_day");
    expect(await setGroupAttendance(events[0], "Непостоечка", "all_day")).toBe(0);

    await admin.from("venues").delete().eq("id", venue!.id);
  });
});
