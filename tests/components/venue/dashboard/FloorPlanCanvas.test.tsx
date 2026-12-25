import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent, cleanup } from "@testing-library/react";
import { FloorPlanCanvas, type CanvasElement } from "@/components/venue/dashboard/FloorPlanCanvas";
import { DOT } from "@/lib/dot";

const table: CanvasElement = {
  id: "t1",
  x_cm: 100,
  y_cm: 100,
  width_cm: 150,
  height_cm: 150,
  color: "#3B82F6",
  label: "Table 1",
  shape: "circle",
};

const lockedWall: CanvasElement = {
  id: "w1",
  x_cm: 0,
  y_cm: 0,
  width_cm: 100,
  height_cm: 20,
  color: "#525252",
  label: "wall",
  shape: "rect",
  locked: true,
};

function renderCanvas(overrides: Partial<Parameters<typeof FloorPlanCanvas>[0]> = {}) {
  const onSelect = vi.fn();
  const onMoveEnd = vi.fn();
  const onResizeEnd = vi.fn();
  const onRotateEnd = vi.fn();
  const onDelete = vi.fn();
  render(
    <FloorPlanCanvas
      widthCm={2000}
      heightCm={1500}
      elements={[table]}
      selectedElementId={null}
      onSelect={onSelect}
      onMoveEnd={onMoveEnd}
      onResizeEnd={onResizeEnd}
      onRotateEnd={onRotateEnd}
      onDelete={onDelete}
      {...overrides}
    />
  );
  return { onSelect, onMoveEnd, onResizeEnd, onRotateEnd, onDelete };
}

describe("FloorPlanCanvas", () => {
  it("renders each element with its label", () => {
    renderCanvas();
    expect(screen.getByText("Table 1")).toBeInTheDocument();
  });

  it("wraps a label too wide for the table into two lines instead of overflowing it", () => {
    const longLabel: CanvasElement = { ...table, label: "Кумови на невестата" };
    renderCanvas({ elements: [longLabel] });

    const textEl = screen.getByTestId("floor-plan-element-t1").closest("g")!.querySelector("text")!;
    const tspans = textEl.querySelectorAll("tspan");
    expect(tspans.length).toBe(2);
    // Split on a word boundary; the two lines rejoin into the original label.
    expect(`${tspans[0].textContent} ${tspans[1].textContent}`.trim()).toBe("Кумови на невестата");
    // Both lines stay horizontally centered on the table.
    for (const tspan of tspans) {
      expect(tspan.getAttribute("x")).toBe(textEl.getAttribute("x"));
    }
  });

  it("keeps a short label on one line with no tspan wrapper", () => {
    renderCanvas();
    const textEl = screen.getByTestId("floor-plan-element-t1").closest("g")!.querySelector("text")!;
    expect(textEl.querySelectorAll("tspan").length).toBe(0);
    expect(textEl.textContent).toBe("Table 1");
  });

  it("a press on a chair selects its table, not the empty floor", () => {
    const { onSelect } = renderCanvas({ elements: [{ ...table, seatCount: 8 }] });
    const chair = screen.getByTestId("floor-plan-element-t1").closest("g")!.querySelector("g rect")!;
    fireEvent.pointerDown(chair);
    expect(onSelect).toHaveBeenCalledWith("t1");
    expect(onSelect).not.toHaveBeenCalledWith(null);
  });

  it("puts the size of a selected table below its chairs", () => {
    renderCanvas({ elements: [table], selectedElementId: "t1" });
    const bare = Number(screen.getByTestId("floor-plan-size-t1").getAttribute("y"));
    cleanup();
    renderCanvas({ elements: [{ ...table, seatCount: 8 }], selectedElementId: "t1" });
    const label = screen.getByTestId("floor-plan-size-t1");
    expect(label).toHaveTextContent("1.50×1.50 m");
    expect(Number(label.getAttribute("y"))).toBeGreaterThan(bare);
  });

  it("selects an element on pointer down, and deselects on empty canvas pointer down", () => {
    const { onSelect } = renderCanvas();
    fireEvent.pointerDown(screen.getByTestId("floor-plan-element-t1"));
    expect(onSelect).toHaveBeenCalledWith("t1");

    fireEvent.pointerDown(screen.getByTestId("floor-plan-canvas"));
    expect(onSelect).toHaveBeenLastCalledWith(null);
  });

  it("shows the resize handle and delete badge only for a selected, unlocked element", () => {
    renderCanvas({ selectedElementId: "t1" });
    expect(screen.getByTestId("floor-plan-resize-t1")).toBeInTheDocument();
    expect(screen.getByTestId("floor-plan-delete-t1")).toBeInTheDocument();
  });

  it("never shows a resize handle or delete badge for a locked element, even when selected", () => {
    renderCanvas({ elements: [lockedWall], selectedElementId: "w1" });
    expect(screen.queryByTestId("floor-plan-resize-w1")).not.toBeInTheDocument();
    expect(screen.queryByTestId("floor-plan-delete-w1")).not.toBeInTheDocument();
  });

  it("never shows a rotate handle for a locked element, even when selected", () => {
    renderCanvas({ elements: [lockedWall], selectedElementId: "w1" });
    expect(screen.queryByTestId("floor-plan-rotate-w1")).not.toBeInTheDocument();
  });

  it("shows the rotate handle for a selected, unlocked element", () => {
    renderCanvas({ selectedElementId: "t1" });
    expect(screen.getByTestId("floor-plan-rotate-t1")).toBeInTheDocument();
  });

  it("dragging an element persists its final position on pointer up, translated to real-world cm", () => {
    const { onMoveEnd } = renderCanvas();
    const el = screen.getByTestId("floor-plan-element-t1");
    fireEvent.pointerDown(el, { clientX: 300, clientY: 300 });
    // Move 40px right, 40px down = 100cm right, 100cm down at PX_PER_CM=0.4.
    fireEvent.pointerMove(window, { clientX: 340, clientY: 340 });
    fireEvent.pointerUp(window);
    expect(onMoveEnd).toHaveBeenCalledWith("t1", 200, 200);
  });

  it("clamps a drag so the element cannot be moved outside the room bounds", () => {
    const { onMoveEnd } = renderCanvas();
    const el = screen.getByTestId("floor-plan-element-t1");
    fireEvent.pointerDown(el, { clientX: 300, clientY: 300 });
    // Attempt to move far past the room's right/bottom edge.
    fireEvent.pointerMove(window, { clientX: 5000, clientY: 5000 });
    fireEvent.pointerUp(window);
    // Room is 2000x1500cm, element is 150x150cm, so max x/y is 1850/1350.
    expect(onMoveEnd).toHaveBeenCalledWith("t1", 1850, 1350);
  });

  it("a locked element does not start a drag", () => {
    const { onMoveEnd } = renderCanvas({ elements: [lockedWall], selectedElementId: "w1" });
    const el = screen.getByTestId("floor-plan-element-w1");
    fireEvent.pointerDown(el, { clientX: 100, clientY: 100 });
    fireEvent.pointerMove(window, { clientX: 200, clientY: 200 });
    fireEvent.pointerUp(window);
    expect(onMoveEnd).not.toHaveBeenCalled();
  });

  it("resizing via the handle persists the final size on pointer up", () => {
    const { onResizeEnd } = renderCanvas({ selectedElementId: "t1" });
    const handle = screen.getByTestId("floor-plan-resize-t1");
    fireEvent.pointerDown(handle, { clientX: 300, clientY: 300 });
    // Grow 20px right, 20px down = 50cm each dimension at PX_PER_CM=0.4.
    fireEvent.pointerMove(window, { clientX: 320, clientY: 320 });
    fireEvent.pointerUp(window);
    expect(onResizeEnd).toHaveBeenCalledWith("t1", 200, 200);
  });

  it("clicking the delete badge calls onDelete and does not also trigger a move", () => {
    const { onDelete, onMoveEnd } = renderCanvas({ selectedElementId: "t1" });
    fireEvent.pointerDown(screen.getByTestId("floor-plan-delete-t1"));
    expect(onDelete).toHaveBeenCalledWith("t1");
    expect(onMoveEnd).not.toHaveBeenCalled();
  });

  it("calls onMoveEnd exactly once per completed drag, even across a re-render mid-drag", () => {
    const onMoveEnd = vi.fn();
    const { rerender } = render(
      <FloorPlanCanvas
        widthCm={2000}
        heightCm={1500}
        elements={[table]}
        selectedElementId={null}
        onSelect={vi.fn()}
        onMoveEnd={onMoveEnd}
        onResizeEnd={vi.fn()}
        onRotateEnd={vi.fn()}
        onDelete={vi.fn()}
      />
    );
    const el = screen.getByTestId("floor-plan-element-t1");
    fireEvent.pointerDown(el, { clientX: 300, clientY: 300 });
    fireEvent.pointerMove(window, { clientX: 320, clientY: 320 });
    // Simulate a parent re-render occurring mid-drag (e.g. an unrelated state change).
    rerender(
      <FloorPlanCanvas
        widthCm={2000}
        heightCm={1500}
        elements={[table]}
        selectedElementId="t1"
        onSelect={vi.fn()}
        onMoveEnd={onMoveEnd}
        onResizeEnd={vi.fn()}
        onRotateEnd={vi.fn()}
        onDelete={vi.fn()}
      />
    );
    fireEvent.pointerUp(window);
    expect(onMoveEnd).toHaveBeenCalledTimes(1);
  });

  it("marks two overlapping elements with a warning stroke, and non-overlapping elements are unmarked", () => {
    const overlapping: CanvasElement = {
      id: "t2",
      x_cm: 150,
      y_cm: 150,
      width_cm: 150,
      height_cm: 150,
      color: "#3B82F6",
      label: "Table 2",
      shape: "circle",
    };
    const farAway: CanvasElement = {
      id: "t3",
      x_cm: 1500,
      y_cm: 1200,
      width_cm: 100,
      height_cm: 100,
      color: "#3B82F6",
      label: "Table 3",
      shape: "circle",
    };
    renderCanvas({ elements: [table, overlapping, farAway] });
    expect(screen.getByTestId("floor-plan-element-t1")).toHaveAttribute("stroke", "#dc2626");
    expect(screen.getByTestId("floor-plan-element-t2")).toHaveAttribute("stroke", "#dc2626");
    expect(screen.getByTestId("floor-plan-element-t3")).toHaveAttribute("stroke", "none");
  });

  it("updates the overlap warning live while dragging one element into another", () => {
    const stationary: CanvasElement = {
      id: "t2",
      x_cm: 1000,
      y_cm: 1000,
      width_cm: 150,
      height_cm: 150,
      color: "#3B82F6",
      label: "Table 2",
      shape: "circle",
    };
    renderCanvas({ elements: [table, stationary] });
    expect(screen.getByTestId("floor-plan-element-t1")).toHaveAttribute("stroke", "none");

    const el = screen.getByTestId("floor-plan-element-t1");
    fireEvent.pointerDown(el, { clientX: 300, clientY: 300 });
    // Drag t1 (100,100 150x150) onto t2 (1000,1000 150x150): move by 900cm each axis = 360px at 0.4 px/cm.
    fireEvent.pointerMove(window, { clientX: 660, clientY: 660 });
    expect(screen.getByTestId("floor-plan-element-t1")).toHaveAttribute("stroke", "#dc2626");
    expect(screen.getByTestId("floor-plan-element-t2")).toHaveAttribute("stroke", "#dc2626");
    fireEvent.pointerUp(window);
  });

  it("rotating via the handle persists the final rotation on pointer up", () => {
    const { onRotateEnd } = renderCanvas({ selectedElementId: "t1" });
    const handle = screen.getByTestId("floor-plan-rotate-t1");
    // Element t1 is 100,100 150x150cm -> center at (175,175)cm -> (70,70)px. jsdom's
    // getBoundingClientRect is all-zero, so the canvas origin is page (0,0).
    // Start directly right of center (angle 0deg), end directly below center (angle 90deg).
    fireEvent.pointerDown(handle, { clientX: 120, clientY: 70 });
    fireEvent.pointerMove(window, { clientX: 70, clientY: 120 });
    fireEvent.pointerUp(window);
    expect(onRotateEnd).toHaveBeenCalledWith("t1", 90);
  });

  it.each(["element", "resize", "rotate"])("a drag the system interrupts (%s) puts the table back and saves nothing, also on the next touch", (handle) => {
    const { onMoveEnd, onResizeEnd, onRotateEnd } = renderCanvas({ selectedElementId: "t1" });
    const svg = screen.getByTestId("floor-plan-canvas");
    const before = svg.innerHTML;
    fireEvent.pointerDown(screen.getByTestId(`floor-plan-${handle}-t1`), { pointerId: 1, clientX: 120, clientY: 70 });
    fireEvent.pointerMove(window, { pointerId: 1, clientX: 150, clientY: 120 });
    expect(svg.innerHTML).not.toBe(before);

    fireEvent.pointerCancel(window, { pointerId: 1 });
    expect(svg.innerHTML).toBe(before);

    fireEvent.pointerDown(svg, { pointerId: 2, clientX: 400, clientY: 300 });
    fireEvent.pointerMove(window, { pointerId: 2, clientX: 420, clientY: 300 });
    fireEvent.pointerUp(window, { pointerId: 2 });
    expect(svg.innerHTML).toBe(before);
    for (const save of [onMoveEnd, onResizeEnd, onRotateEnd]) expect(save).not.toHaveBeenCalled();
  });

  it("another finger being interrupted (a resting palm) does not stop the drag", () => {
    const { onMoveEnd } = renderCanvas();
    fireEvent.pointerDown(screen.getByTestId("floor-plan-element-t1"), { pointerId: 1, clientX: 300, clientY: 300 });
    fireEvent.pointerMove(window, { pointerId: 1, clientX: 320, clientY: 320 });
    fireEvent.pointerCancel(window, { pointerId: 2 });
    fireEvent.pointerMove(window, { pointerId: 1, clientX: 340, clientY: 340 });
    fireEvent.pointerUp(window, { pointerId: 1 });
    expect(onMoveEnd).toHaveBeenCalledWith("t1", 200, 200);
  });

  // Same start for all three handles; finger 1 ends 40px right, 40px down of where it began.
  it.each([
    ["element", "onMoveEnd", ["t1", 200, 200]],
    ["resize", "onResizeEnd", ["t1", 250, 250]],
    ["rotate", "onRotateEnd", ["t1", 45]],
  ] as const)("a second finger neither moves nor drops what the first one holds (%s)", (handle, save, saved) => {
    const callbacks = renderCanvas({ selectedElementId: "t1", elements: [table, { ...table, id: "t2", x_cm: 900 }] });
    const svg = screen.getByTestId("floor-plan-canvas");
    const first = { pointerId: 1, isPrimary: true };
    const second = { pointerId: 2, isPrimary: false };
    fireEvent.pointerDown(screen.getByTestId(`floor-plan-${handle}-t1`), { ...first, clientX: 110, clientY: 70 });
    fireEvent.pointerMove(window, { ...first, clientX: 130, clientY: 90 });
    const held = svg.innerHTML;
    callbacks.onSelect.mockClear();

    // On the empty floor, then on another table.
    for (const target of [svg, screen.getByTestId("floor-plan-element-t2")]) {
      fireEvent.pointerDown(target, { ...second, clientX: 500, clientY: 400 });
      fireEvent.pointerMove(window, { ...second, clientX: 520, clientY: 430 });
      fireEvent.pointerUp(window, second);
    }
    expect(svg.innerHTML).toBe(held);
    expect(callbacks.onSelect).not.toHaveBeenCalled();
    expect(callbacks[save]).not.toHaveBeenCalled();

    fireEvent.pointerMove(window, handle === "rotate" ? { ...first, clientX: 110, clientY: 110 } : { ...first, clientX: 150, clientY: 110 });
    fireEvent.pointerUp(window, first);
    expect(callbacks[save].mock.calls).toEqual([saved]);
  });

  it("a second finger on the delete badge does not delete the table being dragged", () => {
    const { onDelete, onMoveEnd } = renderCanvas({ selectedElementId: "t1" });
    fireEvent.pointerDown(screen.getByTestId("floor-plan-element-t1"), { pointerId: 1, isPrimary: true, clientX: 300, clientY: 300 });
    fireEvent.pointerMove(window, { pointerId: 1, clientX: 340, clientY: 340 });
    fireEvent.pointerDown(screen.getByTestId("floor-plan-delete-t1"), { pointerId: 2, isPrimary: false });
    fireEvent.pointerUp(window, { pointerId: 2 });
    expect(onDelete).not.toHaveBeenCalled();
    fireEvent.pointerUp(window, { pointerId: 1 });
    expect(onMoveEnd.mock.calls).toEqual([["t1", 200, 200]]);
  });

  it("a drag whose end never arrived does not block the next one", () => {
    const { onMoveEnd } = renderCanvas();
    const el = screen.getByTestId("floor-plan-element-t1");
    fireEvent.pointerDown(el, { pointerId: 1, isPrimary: true, clientX: 300, clientY: 300 });
    fireEvent.pointerMove(window, { pointerId: 1, clientX: 310, clientY: 310 });
    fireEvent.pointerDown(el, { pointerId: 5, isPrimary: true, clientX: 300, clientY: 300 });
    fireEvent.pointerMove(window, { pointerId: 5, clientX: 340, clientY: 340 });
    fireEvent.pointerUp(window, { pointerId: 5 });
    expect(onMoveEnd.mock.calls).toEqual([["t1", 200, 200]]);
  });

  it("applies a rotation transform to an element's shape group", () => {
    const rotated: CanvasElement = { ...table, id: "t4", rotationDeg: 45 };
    renderCanvas({ elements: [rotated] });
    const group = screen.getByTestId("floor-plan-rotation-group-t4");
    expect(group.getAttribute("transform")).toContain("rotate(45");
  });
});

describe("FloorPlanCanvas select mode", () => {
  it("calls onToggleSelect on pointer down for an unlocked element, instead of starting a drag", () => {
    const onToggleSelect = vi.fn();
    const onMoveEnd = vi.fn();
    renderCanvas({ mode: "select", selectedIds: [], onToggleSelect, onMoveEnd });

    const el = screen.getByTestId("floor-plan-element-t1");
    fireEvent.pointerDown(el, { clientX: 100, clientY: 100 });
    fireEvent.pointerMove(window, { clientX: 150, clientY: 150 });
    fireEvent.pointerUp(window);

    expect(onToggleSelect).toHaveBeenCalledWith("t1");
    expect(onMoveEnd).not.toHaveBeenCalled();
  });

  it("does not call onToggleSelect for a locked element in select mode", () => {
    const onToggleSelect = vi.fn();
    renderCanvas({ mode: "select", selectedIds: [], onToggleSelect, elements: [lockedWall] });

    fireEvent.pointerDown(screen.getByTestId("floor-plan-element-w1"));
    expect(onToggleSelect).not.toHaveBeenCalled();
  });

  it("highlights every id in selectedIds, and never renders resize/rotate/delete handles, in select mode", () => {
    renderCanvas({ mode: "select", selectedIds: ["t1"], onToggleSelect: vi.fn() });

    expect(screen.getByTestId("floor-plan-element-t1")).toHaveAttribute("stroke", "#171717");
    expect(screen.queryByTestId("floor-plan-resize-t1")).not.toBeInTheDocument();
    expect(screen.queryByTestId("floor-plan-rotate-t1")).not.toBeInTheDocument();
    expect(screen.queryByTestId("floor-plan-delete-t1")).not.toBeInTheDocument();
  });

  it("defaults to edit mode, leaving every existing caller's behavior unchanged", () => {
    const onMoveEnd = vi.fn();
    renderCanvas({ onMoveEnd });
    const el = screen.getByTestId("floor-plan-element-t1");
    fireEvent.pointerDown(el, { clientX: 300, clientY: 300 });
    fireEvent.pointerMove(window, { clientX: 340, clientY: 340 });
    fireEvent.pointerUp(window);
    expect(onMoveEnd).toHaveBeenCalledWith("t1", 200, 200);
  });
});

describe("FloorPlanCanvas highlight", () => {
  it("outlines a highlighted element in gold", () => {
    renderCanvas({ elements: [{ ...table, highlighted: true }] });
    const el = screen.getByTestId("floor-plan-element-t1");
    expect(el).toHaveAttribute("data-highlighted", "true");
    expect(el).toHaveAttribute("stroke", "#B8913A");
  });
});

describe("FloorPlanCanvas zoom", () => {
  it("scales the drawing and keeps drags in real centimetres", () => {
    const { onMoveEnd } = renderCanvas({ zoom: 2 });
    const svg = screen.getByTestId("floor-plan-canvas");
    expect(svg).toHaveAttribute("width", String(2000 * 0.4 * 2));
    expect(svg).toHaveClass("touch-none");
    fireEvent.pointerDown(screen.getByTestId("floor-plan-element-t1"), { clientX: 0, clientY: 0 });
    fireEvent.pointerMove(window, { clientX: 80, clientY: 0 });
    fireEvent.pointerUp(window, { clientX: 80, clientY: 0 });
    // 80 screen px at 0.8 px/cm = 100 cm.
    expect(onMoveEnd).toHaveBeenCalledWith("t1", 200, 100);
  });
});

describe("FloorPlanCanvas inside a parent with a CSS scale", () => {
  // t1 is 100,100 150x150 cm; one centimetre is 0.4 px times the parent's scale.
  describe.each([0.5, 1, 1.4])("at %s", (parentScale) => {
    const px = (cm: number) => cm * 0.4 * parentScale;

    it("is drawn the same size: the parent does the scaling", () => {
      renderCanvas({ parentScale });
      expect(screen.getByTestId("floor-plan-canvas")).toHaveAttribute("width", String(2000 * 0.4));
    });

    it("a move follows the pointer", () => {
      const { onMoveEnd } = renderCanvas({ parentScale });
      fireEvent.pointerDown(screen.getByTestId("floor-plan-element-t1"), { clientX: 0, clientY: 0 });
      fireEvent.pointerMove(window, { clientX: px(300), clientY: px(200) });
      fireEvent.pointerUp(window);
      const [id, x, y] = onMoveEnd.mock.calls[0];
      expect(id).toBe("t1");
      expect(x).toBeCloseTo(400, 6);
      expect(y).toBeCloseTo(300, 6);
    });

    it("a resize follows the pointer", () => {
      const { onResizeEnd } = renderCanvas({ parentScale, selectedElementId: "t1" });
      fireEvent.pointerDown(screen.getByTestId("floor-plan-resize-t1"), { clientX: 0, clientY: 0 });
      fireEvent.pointerMove(window, { clientX: px(50), clientY: px(80) });
      fireEvent.pointerUp(window);
      const [id, w, h] = onResizeEnd.mock.calls[0];
      expect(id).toBe("t1");
      expect(w).toBeCloseTo(200, 6);
      expect(h).toBeCloseTo(230, 6);
    });

    it("a rotation turns around the element's centre on screen", () => {
      const { onRotateEnd } = renderCanvas({ parentScale, selectedElementId: "t1" });
      const centre = px(175);
      fireEvent.pointerDown(screen.getByTestId("floor-plan-rotate-t1"), { clientX: centre + 50, clientY: centre });
      fireEvent.pointerMove(window, { clientX: centre, clientY: centre + 50 });
      fireEvent.pointerUp(window);
      expect(onRotateEnd).toHaveBeenCalledWith("t1", 90);
    });
  });
});

describe("FloorPlanCanvas text on small tables", () => {
  const seated: CanvasElement = { ...table, width_cm: 180, height_cm: 180, label: "Маса 12", badge: "8/10", seatCount: 10 };
  const written = () => {
    const group = screen.getByTestId("floor-plan-element-t1").closest("g")!;
    return { texts: Array.from(group.querySelectorAll("text")).map((t) => t.textContent), sizes: Array.from(group.querySelectorAll("text")).map((t) => Number(t.getAttribute("font-size"))), title: group.querySelector("title")?.textContent };
  };

  it("at full size a table shows its name and seats", () => {
    renderCanvas({ elements: [seated] });
    expect(written()).toMatchObject({ texts: ["Маса 12", "8/10"], title: undefined });
  });

  it("a plan shown whole on a phone leaves only the number, inside the table; the rest is said on hover", () => {
    renderCanvas({ elements: [seated], zoom: 0.36 });
    expect(written()).toMatchObject({ texts: ["12"], title: `Маса 12${DOT}8/10` });
  });

  it("shrunk by its parent, the plan does the same and the number stays readable on the screen", () => {
    renderCanvas({ elements: [seated], parentScale: 0.36 });
    expect(written().texts).toEqual(["12"]);
    expect(written().sizes[0] * 0.36).toBeGreaterThanOrEqual(11.9);
  });
});

describe("FloorPlanCanvas watermark (Project C)", () => {
  it("renders the venue's logo faintly behind the plan when given one, and nothing when not", () => {
    renderCanvas({ watermarkUrl: "https://cdn.example/logo.png" });
    const watermark = screen.getByTestId("floor-plan-watermark");
    expect(watermark).toHaveAttribute("href", "https://cdn.example/logo.png");
    expect(watermark).toHaveAttribute("opacity", "0.1");
  });

  it("renders no watermark element without a logo", () => {
    renderCanvas();
    expect(screen.queryByTestId("floor-plan-watermark")).not.toBeInTheDocument();
  });
});

describe("FloorPlanCanvas chair rendering (round and rectangular tables)", () => {
  it("draws one chair mark per seat around a round table's rim when seatCount is given", () => {
    renderCanvas({ elements: [{ ...table, seatCount: 6 }] });
    const group = screen.getByTestId("floor-plan-element-t1").closest("g")!;
    expect(group.querySelectorAll("rect")).toHaveLength(6);
  });

  it("draws no chairs without a seatCount", () => {
    renderCanvas({ elements: [table] });
    const group = screen.getByTestId("floor-plan-element-t1").closest("g")!;
    expect(group.querySelectorAll("rect")).toHaveLength(0);
  });

  it("draws chairs around a rectangular table's sides too, when seatCount is set", () => {
    renderCanvas({ elements: [{ ...lockedWall, seatCount: 6 }] });
    const group = screen.getByTestId("floor-plan-element-w1").closest("g")!;
    expect(group.querySelectorAll("rect")).toHaveLength(7); // the table itself + 6 chairs
  });

  it("numbers the chairs 1..seatCount only on the selected table", () => {
    renderCanvas({ elements: [{ ...table, seatCount: 6 }], selectedElementId: "t1" });
    const group = screen.getByTestId("floor-plan-element-t1").closest("g")!;
    expect(Array.from(group.querySelectorAll('[data-testid="seat-number"]')).map((t) => t.textContent)).toEqual([
      "1", "2", "3", "4", "5", "6",
    ]);
  });

  // Seats are numbered for the list of one table's guests; where whole tables are picked there is no such list.
  it("leaves the chairs unnumbered where whole tables are picked", () => {
    renderCanvas({ elements: [{ ...table, seatCount: 6 }], mode: "select", selectedIds: ["t1"], onToggleSelect: vi.fn() });
    const group = screen.getByTestId("floor-plan-element-t1").closest("g")!;
    expect(group.querySelectorAll('[data-testid="seat-number"]')).toHaveLength(0);
  });

  it("leaves the chairs unnumbered when the table isn't selected", () => {
    renderCanvas({ elements: [{ ...table, seatCount: 6 }], selectedElementId: null });
    const group = screen.getByTestId("floor-plan-element-t1").closest("g")!;
    expect(group.querySelectorAll('[data-testid="seat-number"]')).toHaveLength(0);
  });
});

describe("FloorPlanCanvas background pan (touch)", () => {
  it("dragging the empty floor scrolls the plan and the page instead of doing nothing", () => {
    const scrollBy = vi.spyOn(window, "scrollBy").mockImplementation(() => {});
    const onSelect = vi.fn();
    render(
      <div data-testid="scroller" style={{ overflowX: "auto" }}>
        <FloorPlanCanvas
          widthCm={2000}
          heightCm={1500}
          elements={[table]}
          selectedElementId={null}
          onSelect={onSelect}
          onMoveEnd={vi.fn()}
          onResizeEnd={vi.fn()}
          onRotateEnd={vi.fn()}
          onDelete={vi.fn()}
        />
      </div>,
    );
    const scroller = screen.getByTestId("scroller");
    scroller.scrollLeft = 200;
    fireEvent.pointerDown(screen.getByTestId("floor-plan-canvas"), { clientX: 300, clientY: 300 });
    fireEvent.pointerMove(window, { clientX: 250, clientY: 260 });
    fireEvent.pointerUp(window, { clientX: 250, clientY: 260 });
    expect(scroller.scrollLeft).toBe(250);
    expect(scrollBy).toHaveBeenCalledWith(0, 40);
    expect(onSelect).toHaveBeenCalledWith(null);
  });

  it("a second finger on the empty floor neither jumps the view nor ends the first finger's pan", () => {
    const scrollBy = vi.spyOn(window, "scrollBy").mockImplementation(() => {});
    scrollBy.mockClear();
    render(
      <div data-testid="scroller" style={{ overflowX: "auto" }}>
        <FloorPlanCanvas widthCm={2000} heightCm={1500} elements={[table]} selectedElementId={null} onSelect={vi.fn()} onMoveEnd={vi.fn()} onResizeEnd={vi.fn()} onRotateEnd={vi.fn()} onDelete={vi.fn()} />
      </div>,
    );
    const scroller = screen.getByTestId("scroller");
    scroller.scrollLeft = 200;
    const first = { pointerId: 1, isPrimary: true };
    const second = { pointerId: 2, isPrimary: false };
    const floor = screen.getByTestId("floor-plan-canvas");
    fireEvent.pointerDown(floor, { ...first, clientX: 300, clientY: 300 });
    fireEvent.pointerDown(floor, { ...second, clientX: 700, clientY: 600 });
    fireEvent.pointerMove(window, { ...second, clientX: 720, clientY: 620 });
    expect(scroller.scrollLeft).toBe(200);
    expect(scrollBy).not.toHaveBeenCalled();
    fireEvent.pointerUp(window, { ...second, clientX: 720, clientY: 620 });
    fireEvent.pointerMove(window, { ...first, clientX: 250, clientY: 300 });
    expect(scroller.scrollLeft).toBe(250);
  });
});
