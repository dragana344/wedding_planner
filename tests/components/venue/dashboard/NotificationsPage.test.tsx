import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock("@/lib/supabase/server", () => ({ createServerSupabaseClient: vi.fn(async () => ({})) }));
vi.mock("@/lib/venue/current-venue", () => ({ getCurrentVenueId: vi.fn(async () => "v1") }));

const listVenueNotifications = vi.fn();
vi.mock("@/lib/venue/notifications", () => ({
  listVenueNotifications: (...args: unknown[]) => listVenueNotifications(...args),
  listAuditPeople: (...a: [string, { managerNames: boolean }]) => listAuditPeople(...a),
}));
const listAuditPeople = vi.fn<(venueId: string, options: { managerNames: boolean }) => Promise<string[]>>(async () => []);
// Only shown once there are 2+ managers (see the page); empty here keeps these tests focused on the notification list itself.
const listManagers = vi.fn(async (): Promise<{ name: string }[]> => []);
vi.mock("@/lib/venue/managers", () => ({ listManagers: () => listManagers() }));
const elevation = vi.hoisted(() => ({ token: null as string | null }));
vi.mock("@/components/venue/shell/ManagerElevationContext", () => ({
  useManagerElevation: () => ({ token: elevation.token }),
  reportElevationRejected: vi.fn(),
}));

import NotificationsPage from "@/app/venue/notifications/page";

/** The page is rendered for the shared staff login. */
const NO_NAMES = { managerNames: false };

const item = { id: "n1", at: "2028-01-01T10:00:00Z", kind: "event_created" as const, color: "blue" as const, unseen: false, eventId: null, title: "Нов настан", detail: null };

describe("venue NotificationsPage", () => {
  beforeEach(() => {
    listVenueNotifications.mockReset();
    listManagers.mockResolvedValue([]);
    listAuditPeople.mockResolvedValue([]);
    elevation.token = null;
  });

  it("puts the period picker in the search row and counts each pill", async () => {
    listVenueNotifications.mockResolvedValueOnce([item]);
    const { container } = render(await NotificationsPage({ searchParams: Promise.resolve({}) }));
    const tools = container.querySelector(".nf-tools")!;
    expect(tools.querySelector("input[type='search']")).toBeTruthy();
    expect(tools.querySelector("button[aria-label^='Избери период']")).toHaveTextContent("По период");
    expect(screen.getByRole("link", { name: "Сите" })).toHaveTextContent("Сите1");
    expect(screen.getByRole("link", { name: "Настани" })).toHaveTextContent("Настани1");
    // No colour filter: the one list feeds the counts, no extra query.
    expect(listVenueNotifications).toHaveBeenCalledTimes(1);
  });

  it("shows the ranged results inside the popup once a period is selected", async () => {
    listVenueNotifications.mockResolvedValueOnce([item]); // default last-50 call
    listVenueNotifications.mockResolvedValueOnce([{ ...item, id: "n2", title: "Стар настан" }]); // ranged call
    render(await NotificationsPage({ searchParams: Promise.resolve({ notifFrom: "2028-01-01", notifTo: "2028-01-31" }) }));
    expect(screen.getByText("Стар настан")).toBeInTheDocument();
    expect(listVenueNotifications).toHaveBeenLastCalledWith(
      {},
      "v1",
      200,
      expect.objectContaining({ from: expect.any(String), to: expect.any(String) }),
      undefined,
      undefined,
      NO_NAMES,
    );
  });

  it("asks for the colour before the limit, and the legend links keep the range", async () => {
    const red = { ...item, id: "n3", kind: "data_exported" as const, color: "red" as const, title: "Извоз на податоци" };
    listVenueNotifications.mockResolvedValueOnce([red]).mockResolvedValueOnce([red, item]).mockResolvedValueOnce([red]);
    render(await NotificationsPage({ searchParams: Promise.resolve({ color: "red", notifFrom: "2028-01-01", notifTo: "2028-01-31" }) }));
    expect(listVenueNotifications).toHaveBeenNthCalledWith(1, {}, "v1", 50, undefined, "red", undefined, NO_NAMES);
    // The pill counts come from the unfiltered list, so every pill keeps its number.
    expect(listVenueNotifications).toHaveBeenNthCalledWith(2, {}, "v1", 50, undefined, undefined, undefined, NO_NAMES);
    expect(listVenueNotifications).toHaveBeenNthCalledWith(3, {}, "v1", 200, expect.objectContaining({ from: expect.any(String) }), "red", undefined, NO_NAMES);
    expect(screen.getByRole("link", { name: "Сите" })).toHaveTextContent("Сите2");
    const link = screen.getByRole("link", { name: "Приватност" });
    expect(link).toHaveAttribute("aria-current", "true");
    expect(link.getAttribute("href")).toBe("/venue/notifications?notifFrom=2028-01-01&notifTo=2028-01-31&color=red");
  });

  it("doesn't name the managers to plain staff, neither as a filter nor through the address (T1.3)", async () => {
    listManagers.mockResolvedValue([{ name: "Горан" }]);
    // Plain staff get only the names staff typed themselves; the managers' are left out by the query (0241).
    listAuditPeople.mockResolvedValue(["Ивана", "Стефан"]);
    listVenueNotifications.mockResolvedValue([item]);
    const { container } = render(await NotificationsPage({ searchParams: Promise.resolve({ manager: "Горан" }) }));
    expect(listAuditPeople).toHaveBeenCalledWith("v1", NO_NAMES);
    expect(container).not.toHaveTextContent("Горан");
    expect(container).toHaveTextContent("Ивана");
    expect(listVenueNotifications).toHaveBeenCalledWith({}, "v1", 50, undefined, undefined, undefined, NO_NAMES);
  });

  it("asks for the named view once a manager is signed in", async () => {
    elevation.token = "tok-1";
    listVenueNotifications.mockResolvedValue([{ ...item, detail: "од менаџер" }]);
    const fetchMock = vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({ items: [{ ...item, detail: "од Горан" }], ranged: null, range: null, color: null, person: null, people: ["Горан", "Ивана"], counts: { blue: 1 } }),
    }));
    vi.stubGlobal("fetch", fetchMock);
    const { container } = render(await NotificationsPage({ searchParams: Promise.resolve({}) }));
    await waitFor(() => expect(container).toHaveTextContent("од Горан"));
    expect(fetchMock).toHaveBeenCalledWith("/api/venue/notifications", expect.objectContaining({ headers: { "x-venue-manager-token": "tok-1" } }));
    vi.unstubAllGlobals();
  });
});
