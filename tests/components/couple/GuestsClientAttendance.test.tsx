import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor, within } from "@testing-library/react";
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

import { GuestsClient } from "@/components/couple/GuestsClient";
import type { Guest, GuestStats } from "@/lib/couple/guests";

const guest = (o: Partial<Guest>): Guest => ({
  id: "g1",
  event_id: "e1",
  full_name: "Ана Петровска",
  phone: null,
  party_size: 2,
  rsvp_status: "pending",
  notes: null,
  side: null,
  invite_token: "tok-g1-xxxxxxxxxxxxxxxxxx",
  email: null,
  children_count: 0,
  menu_counts: {},
  allergies: null,
  rsvp_comment: null,
  invitation_sent_at: null,
  invitation_channel: null,
  ...o,
});
const stats: GuestStats = {
  total: 2, confirmed: 0, declined: 0, pending: 2, invited: 0, later: 0, totalAttending: 0, childrenAttending: 0, noMeal: 0,
  menuRechoose: 0, menus: [], notDone: [], invitationsSent: 0, allergyNotes: [],
};

afterEach(() => vi.restoreAllMocks());

describe("GuestsClient attendance (D4)", () => {
  it("shows the 'Само ресторан' mark only on restaurant_only guests, list and details", () => {
    render(<GuestsClient initialGuests={[guest({ id: "a", full_name: "Ана", attendance: "restaurant_only" }), guest({ id: "b", full_name: "Борис", attendance: "all_day" })]} initialStats={stats} eventType="birthday" />);
    expect(screen.getAllByText("Само ресторан")).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: "Детали за Ана" }));
    expect(within(screen.getByRole("dialog", { name: "Ана" })).getByLabelText("Присуство на гостинот")).toHaveValue("restaurant_only");
  });

  it("sends the chosen attendance when adding a guest (default all_day)", async () => {
    const added = guest({ id: "n", full_name: "Нов", attendance: "restaurant_only" });
    global.fetch = vi.fn().mockImplementation(async (url: string) => ({
      ok: true,
      json: async () => (url === "/api/couple/guests" ? { guests: [added], stats } : added),
    }));
    render(<GuestsClient initialGuests={[guest({ id: "x", full_name: "Постоечки" })]} initialStats={stats} eventType="birthday" />);
    fireEvent.click(screen.getByRole("button", { name: "Нов гостин" }));
    const att = screen.getByLabelText("Присуство на гостинот");
    expect(att).toHaveValue("all_day");
    fireEvent.change(att, { target: { value: "restaurant_only" } });
    fireEvent.change(screen.getByLabelText("Име и презиме"), { target: { value: "Нов" } });
    fireEvent.click(screen.getByRole("button", { name: "Додади гостин" }));
    await waitFor(() => expect(global.fetch).toHaveBeenCalledWith("/api/couple/guests", expect.objectContaining({ method: "POST" })));
    const body = JSON.parse((vi.mocked(global.fetch).mock.calls.find((c) => (c[1] as RequestInit | undefined)?.method === "POST")![1] as RequestInit).body as string);
    expect(body.attendance).toBe("restaurant_only");
  });
});

describe("AttendanceEditor in the guest details", () => {
  const openDetails = (g: Guest) => {
    render(<GuestsClient initialGuests={[g]} initialStats={stats} eventType="birthday" />);
    fireEvent.click(screen.getByRole("button", { name: `Детали за ${g.full_name}` }));
    return screen.getByRole("dialog", { name: g.full_name });
  };

  it("saves the new attendance with the guest's version and shows the saved guest", async () => {
    const g = guest({ id: "a", full_name: "Ана", attendance: "all_day", updated_at: "v1" });
    global.fetch = vi.fn().mockImplementation(async (url: string, init?: RequestInit) => ({
      ok: true,
      json: async () => (init?.method === "PATCH" ? { ...g, attendance: "restaurant_only", updated_at: "v2" } : { guests: [g], stats }),
    }));
    const dialog = openDetails(g);
    fireEvent.change(within(dialog).getByLabelText("Присуство на гостинот"), { target: { value: "restaurant_only" } });
    await waitFor(() => expect(within(screen.getByRole("dialog", { name: "Ана" })).getByLabelText("Присуство на гостинот")).toHaveValue("restaurant_only"));
    const call = vi.mocked(global.fetch).mock.calls.find((c) => (c[1] as RequestInit | undefined)?.method === "PATCH")!;
    expect(call[0]).toBe("/api/couple/guests/a");
    expect(JSON.parse((call[1] as RequestInit).body as string)).toMatchObject({ attendance: "restaurant_only", updated_at: "v1", full_name: "Ана" });
  });

  it("on a 409 swaps in the fresh guest so the editor is not stuck", async () => {
    const g = guest({ id: "a", full_name: "Ана", attendance: "all_day", updated_at: "v1" });
    const fresh = { ...g, attendance: "restaurant_only" as const, updated_at: "v2" };
    global.fetch = vi.fn().mockImplementation(async () => ({ ok: false, status: 409, json: async () => ({ error: "стар", current: fresh }) }));
    const dialog = openDetails(g);
    fireEvent.change(within(dialog).getByLabelText("Присуство на гостинот"), { target: { value: "restaurant_only" } });
    await waitFor(() => expect(within(screen.getByRole("dialog", { name: "Ана" })).getByLabelText("Присуство на гостинот")).toHaveValue("restaurant_only"));
  });
});

describe("without personal invitation links in the package", () => {
  const NOTE = "Присуството (целодневен / само ресторан) работи само со лични линкови за поканата, кои не се во вашиот пакет.";
  it("hides the attendance choice in the add form and the details, with a short note instead", () => {
    render(<GuestsClient initialGuests={[guest({ id: "a", full_name: "Ана" })]} initialStats={stats} eventType="birthday" personalLinks={false} />);
    fireEvent.click(screen.getByRole("button", { name: "Нов гостин" }));
    expect(screen.queryByLabelText("Присуство на гостинот")).not.toBeInTheDocument();
    expect(screen.getByText(NOTE)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Детали за Ана" }));
    const dialog = screen.getByRole("dialog", { name: "Ана" });
    expect(within(dialog).queryByLabelText("Присуство на гостинот")).not.toBeInTheDocument();
    expect(within(dialog).getByText(NOTE)).toBeInTheDocument();
  });
});
