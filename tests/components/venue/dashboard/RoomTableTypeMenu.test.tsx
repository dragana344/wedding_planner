import { afterEach, describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { useRoomTableTypes } from "@/components/venue/dashboard/useRoomTableTypes";

const round = { id: "t1", room_id: "r1", name: "Маса 10", shape: "round" as const, seats: 10, width_cm: 160, length_cm: 160, quantity: 4 };

function Tiles() {
  const types = useRoomTableTypes({ roomId: "r1", managerToken: null, layoutElements: [], initialTableTypes: [round] });
  return <>{types.renderTiles(() => {})}</>;
}

afterEach(() => vi.restoreAllMocks());

describe("menu of a table type", () => {
  // 190px wide on a 375px screen: from a tile in the right column it would leave the screen.
  it.each([
    { left: 16, opensLeft: false },
    { left: 200, opensLeft: true },
  ])("stays on the screen when its tile starts at $left px", ({ left, opensLeft }) => {
    vi.spyOn(document.documentElement, "clientWidth", "get").mockReturnValue(375);
    vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(190);
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({ left } as DOMRect);
    render(<Tiles />);
    fireEvent.click(screen.getByRole("button", { name: /Маса 10/ }));
    expect(screen.getByRole("menu").classList.contains("is-left")).toBe(opensLeft);
    // The question about deleting is measured again.
    fireEvent.click(screen.getByRole("menuitem", { name: /Избриши/ }));
    expect(screen.getByRole("menu").classList.contains("is-left")).toBe(opensLeft);
  });
});
