import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";

const menus = vi.hoisted(() => ({
  listArchivedMenuTemplates: vi.fn(),
  restoreMenuTemplate: vi.fn(),
}));
const elevation = vi.hoisted(() => ({ token: "t1" as string | null }));
vi.mock("@/lib/venue/menus", () => ({ listArchivedMenuTemplates: menus.listArchivedMenuTemplates }));
// 0190: restoring goes through the manager route.
vi.mock("@/lib/venue/menus-client", () => ({ restoreMenuTemplateViaApi: menus.restoreMenuTemplate }));
vi.mock("@/components/venue/shell/ManagerElevationContext", () => ({ useManagerToken: () => elevation.token }));

import { ArchivedPackages } from "@/components/venue/dashboard/ArchivedPackages";

afterEach(() => {
  vi.clearAllMocks();
  elevation.token = "t1";
});

describe("ArchivedPackages", () => {
  it("lists archived packages and restores one with Врати", async () => {
    menus.listArchivedMenuTemplates
      .mockResolvedValueOnce([{ id: "p1", name: "Стар пакет", archived_at: "2026-11-01T10:00:00Z" }])
      .mockResolvedValueOnce([]);
    menus.restoreMenuTemplate.mockResolvedValue(undefined);
    const onRestored = vi.fn();
    render(<ArchivedPackages venueId="v1" onRestored={onRestored} />);
    expect(await screen.findByText("Стар пакет")).toBeInTheDocument();
    expect(screen.getByText(/архивиран 01.11.2026/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Врати" }));
    await waitFor(() => expect(menus.restoreMenuTemplate).toHaveBeenCalledWith("p1", "t1"));
    expect(onRestored).toHaveBeenCalled();
    await waitFor(() => expect(screen.queryByText("Стар пакет")).toBeNull());
  });

  it("shows the archive to staff without the Врати button (0190: manager only)", async () => {
    elevation.token = null;
    menus.listArchivedMenuTemplates.mockResolvedValue([{ id: "p1", name: "Стар пакет", archived_at: "2026-11-01T10:00:00Z" }]);
    render(<ArchivedPackages venueId="v1" onRestored={vi.fn()} />);
    expect(await screen.findByText("Стар пакет")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Врати" })).toBeNull();
  });

  it("shows nothing without archived packages", async () => {
    menus.listArchivedMenuTemplates.mockResolvedValue([]);
    const { container } = render(<ArchivedPackages venueId="v1" onRestored={vi.fn()} />);
    await waitFor(() => expect(menus.listArchivedMenuTemplates).toHaveBeenCalled());
    expect(container).toBeEmptyDOMElement();
  });
});
