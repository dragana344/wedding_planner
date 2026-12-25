import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";

// 0190: halls, menus and prices are changed by a manager only; staff see
// them without the add/edit controls, and archived halls are listed with
// "Врати" for a manager.

const elevation = vi.hoisted(() => ({ token: "t1" as string | null }));
const rooms = vi.hoisted(() => ({ listArchivedRooms: vi.fn(), listRoomsWithSeatTotals: vi.fn() }));
const roomsClient = vi.hoisted(() => ({ restoreRoomViaApi: vi.fn(), createRoomViaApi: vi.fn() }));
vi.mock("@/components/venue/shell/ManagerElevationContext", async () => ({
  ManagerElevationContext: (await import("react")).createContext(null),
  useManagerToken: () => elevation.token,
  useManagerElevation: () => ({ managerName: elevation.token ? "М" : null, token: elevation.token, isOwner: false }),
}));
vi.mock("@/lib/venue/rooms", async (orig) => ({ ...(await orig<object>()), ...rooms }));
vi.mock("@/lib/venue/rooms-client", () => roomsClient);
vi.mock("@/lib/venue/menus", async (orig) => ({ ...(await orig<object>()), listArchivedMenuTemplates: vi.fn().mockResolvedValue([]), getMenuItemPhotoUrl: () => null }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn() }), useSearchParams: () => new URLSearchParams() }));
vi.mock("next/link", () => ({ default: ({ children, href }: { children: React.ReactNode; href: string }) => <a href={href}>{children}</a> }));

import { TablesClient } from "@/components/venue/dashboard/TablesClient";
import { MenusClient } from "@/components/venue/dashboard/MenusClient";
import { ReadOnlyProvider } from "@/components/shared/ReadOnlyContext";
import type { MenuItem } from "@/lib/venue/menus";

const hall = { id: "r1", venue_id: "v1", name: "Голема сала", width_cm: 1000, height_cm: 800, archived_at: null, tableTypeCount: 0, seatTotal: 0 };
const dish = { id: "d1", venue_id: "v1", tiers: ["special"], course: "main", name: "Пиле", allergen_tags: [], is_vegetarian: false, is_vegan: false, price: 500, photo_path: null } as MenuItem;

beforeEach(() => {
  vi.clearAllMocks();
  elevation.token = "t1";
  rooms.listArchivedRooms.mockResolvedValue([{ ...hall, id: "old", name: "Стара сала", archived_at: "2026-11-01T10:00:00Z" }]);
  rooms.listRoomsWithSeatTotals.mockResolvedValue([hall]);
  roomsClient.restoreRoomViaApi.mockResolvedValue(undefined);
});

describe("Распоред на маси", () => {
  it("a manager adds halls and restores an archived one", async () => {
    render(<TablesClient venueId="v1" initialRooms={[hall]} />);
    expect(screen.getByRole("button", { name: /Додади просторија/ })).toBeInTheDocument();
    expect(await screen.findByText("Стара сала")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Врати" }));
    await waitFor(() => expect(roomsClient.restoreRoomViaApi).toHaveBeenCalledWith("old", "t1"));
  });

  it("staff see the halls and the archive, without add or Врати", async () => {
    elevation.token = null;
    render(<TablesClient venueId="v1" initialRooms={[hall]} />);
    expect(screen.queryByRole("button", { name: /Додади просторија/ })).not.toBeInTheDocument();
    expect(screen.getByText(/менува само менаџер/)).toBeInTheDocument();
    expect(await screen.findByText("Стара сала")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Врати" })).not.toBeInTheDocument();
  });
});

describe("Мени / Пакети", () => {
  it("staff see dishes and packages without add or edit", () => {
    elevation.token = null;
    render(<MenusClient venueId="v1" initialItems={[dish]} initialTemplates={[{ id: "p1", venue_id: "v1", name: "Свадбено", description: null, items: [dish] }]} />);
    expect(screen.queryByRole("button", { name: /Ново јадење/ })).not.toBeInTheDocument();
    expect(screen.getByText(/Јадења, цени и пакети менува само менаџер/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /^Пакети/ }));
    expect(screen.queryByRole("button", { name: /Нов пакет/ })).not.toBeInTheDocument();
    expect(screen.queryByText("Креирај нов пакет")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Свадбено/ })).toBeDisabled();
  });

  it("a manager gets the add buttons", () => {
    render(<MenusClient venueId="v1" initialItems={[dish]} initialTemplates={[]} />);
    expect(screen.getByRole("button", { name: /Ново јадење/ })).toBeInTheDocument();
  });
});

// The banner above the page already says the account is read-only: unlocking as a manager would change nothing here.
describe("a read-only venue", () => {
  it.each(["t1", null])("does not send anyone to the manager sign-in (token %s)", async (token) => {
    elevation.token = token;
    const { unmount } = render(<ReadOnlyProvider value={true}><TablesClient venueId="v1" initialRooms={[hall]} /></ReadOnlyProvider>);
    expect(await screen.findByText("Стара сала")).toBeInTheDocument();
    expect(screen.queryByText(/менува само менаџер/)).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Врати" })).not.toBeInTheDocument();
    unmount();
    render(<ReadOnlyProvider value={true}><MenusClient venueId="v1" initialItems={[dish]} initialTemplates={[]} /></ReadOnlyProvider>);
    expect(screen.queryByText(/менува само менаџер/)).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Ново јадење/ })).not.toBeInTheDocument();
  });
});
