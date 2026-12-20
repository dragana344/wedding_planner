// Characterization tests for EventSeatingPage written before it is split into
// pieces (b9c). They pin what the other two test files do not: the init effect
// and its once-per-room key, request order, state that survives while a view
// is hidden, sheet/Escape/body-scroll handling, shortcut listeners, which
// error or notice is cleared by which action, and the rendered DOM of both
// looks (snapshots recorded on the pre-split code).
import { StrictMode } from "react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor, within, act } from "@testing-library/react";
import { EventSeatingPage, type SeatingActions } from "@/components/venue/dashboard/EventSeatingPage";
import { PX_PER_CM } from "@/components/venue/dashboard/FloorPlanCanvas";
import { fitZoom } from "@/lib/seating/zoom-to-fit";
import type { EventLayoutElement } from "@/lib/venue/floorplan";
import type { Room, TableType } from "@/lib/venue/rooms";
import type { RoomPreset } from "@/lib/venue/room-presets";
import type { RoomSeating, SeatingProposalView } from "@/lib/seating/types";

vi.mock("next/link", () => ({
  default: ({ children, href, className }: { children: React.ReactNode; href: string; className?: string }) => (
    <a href={href} className={className}>
      {children}
    </a>
  ),
}));

const room = { id: "r1", venue_id: "v1", name: "Голема сала", width_cm: 2000, height_cm: 1500 } as Room;
const tableType = { id: "tt1", room_id: "r1", name: "Round 4", shape: "round", seats: 4, width_cm: 150, length_cm: 150, quantity: 5 } as TableType;
const table: EventLayoutElement = {
  id: "t1", event_id: "e1", room_id: "r1", element_type: "table", table_type_id: "tt1",
  x_cm: 100, y_cm: 100, width_cm: 150, length_cm: 150, rotation_deg: 0, label: null,
};
const table2: EventLayoutElement = { ...table, id: "t2", x_cm: 400 };
const seating: RoomSeating = {
  tables: [
    { elementId: "t1", label: null, number: 1, capacity: 4 },
    { elementId: "t2", label: null, number: 2, capacity: 4 },
  ],
  seats: [{ elementId: "t1", seatNumber: 1, guestId: "g1", guestName: null, displayName: "Ана Петровска" }],
  guests: [
    { id: "g1", fullName: "Ана Петровска", partySize: 1, seatsTaken: 1, side: null },
    { id: "g2", fullName: "Игор Стојанов", partySize: 1, seatsTaken: 0, side: null },
  ],
};
const pending: SeatingProposalView = {
  id: "p1", proposed_by: "couple", status: "pending", note: null, created_by: "Пар",
  created_at: "2026-11-02T10:00:00.000Z", responded_at: null, responded_by: null,
} as SeatingProposalView;
const rejected: SeatingProposalView = {
  id: "p0", proposed_by: "venue", status: "rejected", note: "Премногу тесно", created_by: "Менаџер",
  created_at: "2026-11-01T10:00:00.000Z", responded_at: "2026-11-01T12:00:00.000Z", responded_by: "Пар",
} as SeatingProposalView;
const preset = { id: "pr1", name: "Банкет" } as RoomPreset;

function actions(overrides: Partial<SeatingActions> = {}): SeatingActions {
  return {
    listFixedElements: vi.fn().mockResolvedValue([]),
    listLayoutElements: vi.fn().mockResolvedValue([table, table2]),
    initializeFromStandard: vi.fn().mockResolvedValue([table, table2]),
    addElement: vi.fn().mockResolvedValue({ ...table, id: "new" }),
    moveElement: vi.fn().mockResolvedValue(table),
    resizeElement: vi.fn(),
    rotateElement: vi.fn(),
    relabelElement: vi.fn().mockResolvedValue(table),
    deleteElement: vi.fn().mockResolvedValue(undefined),
    revertToStandard: vi.fn(),
    captureSnapshot: vi.fn().mockResolvedValue(undefined),
    undo: vi.fn().mockResolvedValue([table, table2]),
    getRoomSeating: vi.fn().mockResolvedValue(seating),
    saveTableSeats: vi.fn().mockResolvedValue(seating),
    moveSeat: vi.fn().mockResolvedValue(seating),
    ...overrides,
  };
}

type Props = Parameters<typeof EventSeatingPage>[0];
function ui(a: SeatingActions, extra: Partial<Props> = {}) {
  return (
    <EventSeatingPage
      eventId="e1"
      eventName="Марко и Ана"
      room={room}
      initialFixedElements={[]}
      initialLayoutElements={[table, table2]}
      initialTableTypes={[tableType]}
      initialSeating={seating}
      actions={a}
      skipInitialization
      {...extra}
    />
  );
}
function renderPage(a: SeatingActions, extra: Partial<Props> = {}) {
  const view = render(ui(a, extra));
  return { ...view, again: (a2: SeatingActions, e2: Partial<Props> = {}) => view.rerender(ui(a2, e2)) };
}
function selectTable(id = "t1") {
  fireEvent.pointerDown(screen.getByTestId(`floor-plan-element-${id}`), { clientX: 10, clientY: 10 });
  fireEvent.pointerUp(window, { clientX: 10, clientY: 10 });
}
const flush = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });

/** A controllable matchMedia: `set(true)` is a phone, and fires the change listeners. */
function mockMedia(initial: boolean) {
  const original = window.matchMedia;
  let matches = initial;
  const listeners = new Set<() => void>();
  const mq = {
    get matches() { return matches; },
    media: "",
    addEventListener: (_: string, fn: () => void) => listeners.add(fn),
    removeEventListener: (_: string, fn: () => void) => listeners.delete(fn),
  };
  window.matchMedia = (() => mq) as unknown as typeof window.matchMedia;
  return {
    listeners,
    set(v: boolean) { matches = v; act(() => listeners.forEach((f) => f())); },
    restore() { window.matchMedia = original; },
  };
}

let media: ReturnType<typeof mockMedia> | null = null;
beforeEach(() => {
  vi.restoreAllMocks();
  document.body.style.overflow = "";
});
afterEach(() => {
  media?.restore();
  media = null;
});

describe("init effect and its once-per-room key", () => {
  const names = ["init", "capture", "history", "proposals", "presets"];
  function logged(log: string[]) {
    const rec = <T,>(n: string, v: T) => vi.fn(async () => { log.push(n); return v; });
    return actions({
      initializeFromStandard: rec("init", [table, table2]),
      captureSnapshot: rec("capture", undefined),
      getHistoryState: rec("history", { canUndo: true, canRedo: false }),
      listProposals: rec("proposals", [] as SeatingProposalView[]),
      listPresets: rec("presets", [] as RoomPreset[]),
    });
  }

  it("initialises, snapshots, then loads history, proposals and presets in that order, once per event+room", async () => {
    const log: string[] = [];
    const a = logged(log);
    const view = renderPage(a, { skipInitialization: false });
    await waitFor(() => expect(log).toEqual(names));
    expect(a.initializeFromStandard).toHaveBeenCalledWith("e1", "r1");
    // Same event + room, new props and a new actions object: nothing runs again.
    view.again({ ...a }, { skipInitialization: false, eventName: "Друго" });
    await flush();
    expect(log).toEqual(names);
    // A different room runs the whole sequence again.
    view.again(a, { skipInitialization: false, room: { ...room, id: "r2" } });
    await waitFor(() => expect(log).toEqual([...names, ...names]));
    expect(a.initializeFromStandard).toHaveBeenLastCalledWith("e1", "r2");
    // And so does a different event.
    view.again(a, { skipInitialization: false, room: { ...room, id: "r2" }, eventId: "e2" });
    await waitFor(() => expect(log).toEqual([...names, ...names, ...names]));
  });

  it("under StrictMode's double effect run the layout is initialised once (the key ref)", async () => {
    const log: string[] = [];
    const a = logged(log);
    render(ui(a, { skipInitialization: false }), { wrapper: StrictMode });
    await waitFor(() => expect(log).toContain("presets"));
    expect(a.initializeFromStandard).toHaveBeenCalledTimes(1);
    expect(a.captureSnapshot).toHaveBeenCalledTimes(1);
  });

  it("with skipInitialization it only loads history, proposals and presets, and never initialises", async () => {
    const log: string[] = [];
    const a = logged(log);
    renderPage(a);
    await waitFor(() => expect(log).toEqual(["history", "proposals", "presets"]));
    expect(a.initializeFromStandard).not.toHaveBeenCalled();
    expect(a.captureSnapshot).not.toHaveBeenCalled();
  });

  it("without getHistoryState the single legacy undo is enabled after init and disables itself after use", async () => {
    const a = actions();
    renderPage(a);
    const undo = screen.getByRole("button", { name: "← Врати" });
    expect(undo).toBeEnabled();
    selectTable();
    expect(await screen.findByRole("heading", { name: "Маса 1" })).toBeInTheDocument();
    fireEvent.click(undo);
    await waitFor(() => expect(a.undo).toHaveBeenCalledWith("e1", "r1"));
    await waitFor(() => expect(undo).toBeDisabled());
    // undo clears the selection and reloads the layout and the seats
    expect(screen.queryByRole("heading", { name: "Маса 1" })).not.toBeInTheDocument();
    expect(a.listLayoutElements).toHaveBeenCalledWith("e1", "r1");
    expect(a.getRoomSeating).toHaveBeenCalledWith("e1", "r1");
  });
});

describe("saved plans (presets), venue look", () => {
  it("applies the picked plan after a confirm, replaces the layout, clears the selection, and forgets the pick on another room", async () => {
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    const a = actions({
      listPresets: vi.fn().mockResolvedValue([preset]),
      loadPreset: vi.fn().mockResolvedValue([table2]),
      getHistoryState: vi.fn().mockResolvedValue({ canUndo: true, canRedo: false }),
    });
    const view = renderPage(a);
    const select = await screen.findByLabelText("Избери зачуван план");
    const apply = screen.getByRole("button", { name: "Примени план" });
    expect(apply).toBeDisabled();
    fireEvent.change(select, { target: { value: "pr1" } });
    selectTable();
    expect(await screen.findByRole("heading", { name: "Маса 1" })).toBeInTheDocument();

    fireEvent.click(apply);
    expect(confirm).toHaveBeenCalledWith(
      "Да се примени планот „Банкет“? Моменталниот распоред за оваа сала ќе биде заменет. Сите седнати гости (1) ќе се ослободат. Можете да се вратите со „← Врати“.",
    );
    expect(a.loadPreset).not.toHaveBeenCalled();

    confirm.mockReturnValue(true);
    fireEvent.click(apply);
    await waitFor(() => expect(a.loadPreset).toHaveBeenCalledWith("e1", "r1", "pr1"));
    await waitFor(() => expect(screen.queryByTestId("floor-plan-element-t1")).not.toBeInTheDocument());
    expect(screen.getByTestId("floor-plan-element-t2")).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Маса 1" })).not.toBeInTheDocument();
    await waitFor(() => expect(a.getRoomSeating).toHaveBeenCalled());

    // another room: the pick is forgotten and that room's plans are listed
    view.again(a, { room: { ...room, id: "r2" } });
    await waitFor(() => expect(a.listPresets).toHaveBeenCalledWith("r2"));
    expect(screen.getByLabelText("Избери зачуван план")).toHaveValue("");
    expect(screen.getByRole("button", { name: "Примени план" })).toBeDisabled();
  });
});

describe("errors and notices: which action clears which", () => {
  it("the error is cleared by the next action; a seat notice is cleared by selecting, not by the error", async () => {
    const a = actions({
      addElement: vi.fn().mockRejectedValueOnce(new Error("Нема место")).mockResolvedValue({ ...table, id: "new" }),
      moveSeat: vi.fn().mockRejectedValue(new Error("Столчето е зафатено.")),
      resetToBaseline: vi.fn().mockRejectedValue(new Error("Не оди")),
      getHistoryState: vi.fn().mockResolvedValue({ canUndo: true, canRedo: false }),
    });
    renderPage(a, { look: "couple" });
    // add fails -> alert
    fireEvent.click(screen.getByRole("button", { name: /Додај елемент/ }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "Бина" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Нема место");
    // a failed drop sets a seat notice and leaves the error alone
    selectTable();
    await screen.findByRole("heading", { name: "Маса 1" });
    fireEvent.pointerDown(screen.getByRole("button", { name: "Повлечи Игор Стојанов" }));
    fireEvent.pointerUp(screen.getByTestId("seat-row-2"));
    expect(await screen.findByText("Столчето е зафатено.")).toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent("Нема место");
    // selecting a table clears the notice, not the error
    selectTable("t2");
    await waitFor(() => expect(screen.queryByText("Столчето е зафатено.")).not.toBeInTheDocument());
    expect(screen.getByRole("alert")).toHaveTextContent("Нема место");
    // the next error-setting action replaces it; baseline failure shows its own text
    vi.spyOn(window, "confirm").mockReturnValue(true);
    fireEvent.click(screen.getByRole("button", { name: /Првичен распоред/ }));
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("Не оди"));
    expect(a.resetToBaseline).toHaveBeenCalledWith("e1", "r1");
    // undo starts with setError(null)
    fireEvent.click(screen.getByRole("button", { name: /Врати$/ }));
    await waitFor(() => expect(screen.queryByRole("alert")).not.toBeInTheDocument());
  });

  it("revert to the agreed layout replaces the layout, reloads history and seats, and asks first", async () => {
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    const a = actions({
      resetToBaseline: vi.fn().mockResolvedValue([table2]),
      getHistoryState: vi.fn().mockResolvedValue({ canUndo: true, canRedo: false }),
    });
    renderPage(a, { look: "couple" });
    fireEvent.click(screen.getByRole("button", { name: /Првичен распоред/ }));
    expect(confirm).toHaveBeenCalledWith(
      "Да се врати распоредот на првично договорениот? Вашите последни промени во нацрт-распоредот ќе се изгубат (можете да ги вратите со „← Врати“).",
    );
    expect(a.resetToBaseline).not.toHaveBeenCalled();
    confirm.mockReturnValue(true);
    const callsBefore = (a.getHistoryState as ReturnType<typeof vi.fn>).mock.calls.length;
    fireEvent.click(screen.getByRole("button", { name: /Првичен распоред/ }));
    await waitFor(() => expect(screen.queryByTestId("floor-plan-element-t1")).not.toBeInTheDocument());
    await waitFor(() => expect((a.getHistoryState as ReturnType<typeof vi.fn>).mock.calls.length).toBeGreaterThan(callsBefore));
    await waitFor(() => expect(a.getRoomSeating).toHaveBeenCalledWith("e1", "r1"));
  });
});

describe("undo / redo keyboard shortcuts", () => {
  const history = () => ({ getHistoryState: vi.fn().mockResolvedValue({ canUndo: true, canRedo: true }), redo: vi.fn().mockResolvedValue([table]) });

  it("ignores Ctrl+Z typed in a field, honours Cmd+Z and Shift+Cmd+Z elsewhere", async () => {
    const a = actions(history());
    renderPage(a, { look: "couple" });
    await waitFor(() => expect(a.getHistoryState).toHaveBeenCalled());
    selectTable();
    const field = document.createElement("input");
    document.body.appendChild(field);
    fireEvent.keyDown(field, { key: "z", ctrlKey: true });
    expect(a.undo).not.toHaveBeenCalled();
    fireEvent.keyDown(window, { key: "Z", metaKey: true });
    await waitFor(() => expect(a.undo).toHaveBeenCalledTimes(1));
    fireEvent.keyDown(window, { key: "z", metaKey: true, shiftKey: true });
    await waitFor(() => expect(a.redo).toHaveBeenCalledTimes(1));
    fireEvent.keyDown(window, { key: "y", ctrlKey: true });
    expect(a.undo).toHaveBeenCalledTimes(1);
    field.remove();
  });

  it("listens only with a history state and not view-only, and stops on unmount", async () => {
    const none = actions({ redo: vi.fn() });
    const r1 = renderPage(none);
    fireEvent.keyDown(window, { key: "z", ctrlKey: true });
    expect(none.undo).not.toHaveBeenCalled();
    r1.unmount();

    const ro = actions(history());
    const r2 = renderPage(ro, { viewOnly: true });
    await flush();
    fireEvent.keyDown(window, { key: "z", ctrlKey: true });
    expect(ro.undo).not.toHaveBeenCalled();
    r2.unmount();

    const live = actions(history());
    const r3 = renderPage(live);
    await waitFor(() => expect(live.getHistoryState).toHaveBeenCalled());
    r3.unmount();
    fireEvent.keyDown(window, { key: "z", ctrlKey: true });
    expect(live.undo).not.toHaveBeenCalled();
  });

  it("the shortcut always runs the latest handler (undo while one is running is ignored)", async () => {
    let release: (v: EventLayoutElement[]) => void = () => {};
    const a = actions({
      ...history(),
      undo: vi.fn(() => new Promise<EventLayoutElement[]>((res) => { release = res; })),
    });
    renderPage(a);
    await waitFor(() => expect(a.getHistoryState).toHaveBeenCalled());
    fireEvent.keyDown(window, { key: "z", ctrlKey: true });
    await waitFor(() => expect(a.undo).toHaveBeenCalledTimes(1));
    fireEvent.keyDown(window, { key: "z", ctrlKey: true });
    await flush();
    expect(a.undo).toHaveBeenCalledTimes(1);
    await act(async () => release([table]));
    fireEvent.keyDown(window, { key: "z", ctrlKey: true });
    await waitFor(() => expect(a.undo).toHaveBeenCalledTimes(2));
  });
});

describe("zoom: fit once per room, then manual", () => {
  const original = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "clientWidth");
  let width = 500;
  beforeEach(() => {
    width = 500;
    Object.defineProperty(HTMLElement.prototype, "clientWidth", { configurable: true, get: () => width });
  });
  afterEach(() => {
    if (original) Object.defineProperty(HTMLElement.prototype, "clientWidth", original);
    else delete (HTMLElement.prototype as unknown as Record<string, unknown>).clientWidth;
  });

  for (const look of ["venue", "couple"] as const) {
    it(`${look}: fits the room on mount, keeps manual zoom on prop changes, refits only for another room`, () => {
      const fit1 = Math.round(fitZoom(2000, PX_PER_CM, 500) * 100);
      const view = renderPage(actions(), { look });
      const pct = () => (look === "couple" ? screen.getByTitle("Врати на 100%") : screen.getByText("100%").nextElementSibling!).textContent;
      if (look === "couple") expect(pct()).toBe(`${fit1}%`);
      else expect(screen.getAllByText(`${fit1}%`).length).toBeGreaterThan(0);
      fireEvent.click(screen.getByRole("button", { name: "Зумирај" }));
      const manual = look === "couple" ? pct() : screen.getAllByText(/^\d+%$/).at(-1)!.textContent;
      width = 300;
      view.again(actions(), { look, eventName: "x", room: { ...room, name: "Нова" } });
      const after = look === "couple" ? pct() : screen.getAllByText(/^\d+%$/).at(-1)!.textContent;
      expect(after).toBe(manual);
      view.again(actions(), { look, room: { ...room, id: "r2" } });
      const fit2 = Math.round(fitZoom(2000, PX_PER_CM, 300, 0.25) * 100);
      const refit = look === "couple" ? pct() : screen.getAllByText(/^\d+%$/).at(-1)!.textContent;
      expect(refit).toBe(`${fit2}%`);
    });
  }
});

describe("proposals state survives while the block is hidden, and the approve order", () => {
  it("keeps the opened history and a typed reject note across view-only on/off", async () => {
    const a = actions({
      listProposals: vi.fn().mockResolvedValue([pending, rejected]),
      rejectProposal: vi.fn().mockResolvedValue(undefined),
      approveProposal: vi.fn().mockResolvedValue(undefined),
      sendProposal: vi.fn(),
    });
    const view = renderPage(a);
    fireEvent.click(await screen.findByRole("button", { name: "Историја на промени (1)" }));
    fireEvent.click(screen.getByRole("button", { name: "Одбиј" }));
    fireEvent.change(screen.getByPlaceholderText("Причина (опционално)"), { target: { value: "Не" } });
    view.again(a, { viewOnly: true });
    expect(screen.queryByRole("button", { name: "Сокриј историја на промени" })).not.toBeInTheDocument();
    view.again(a, { viewOnly: false });
    expect(screen.getByRole("button", { name: "Сокриј историја на промени" })).toBeInTheDocument();
    expect(screen.getByPlaceholderText("Причина (опционално)")).toHaveValue("Не");
    // cancel clears the note
    fireEvent.click(screen.getByRole("button", { name: "Откажи" }));
    fireEvent.click(screen.getByRole("button", { name: "Одбиј" }));
    expect(screen.getByPlaceholderText("Причина (опционално)")).toHaveValue("");
  });

  it("approving reloads layout, history, seats, then the proposals, and a failure shows its message", async () => {
    const log: string[] = [];
    const a = actions({
      listProposals: vi.fn(async () => { log.push("proposals"); return [pending]; }),
      listLayoutElements: vi.fn(async () => { log.push("layout"); return [table, table2]; }),
      getHistoryState: vi.fn(async () => { log.push("history"); return { canUndo: true, canRedo: false }; }),
      getRoomSeating: vi.fn(async () => { log.push("seating"); return seating; }),
      approveProposal: vi.fn(async () => { log.push("approve"); }),
      sendProposal: vi.fn(),
    });
    renderPage(a);
    await waitFor(() => expect(log).toEqual(["history", "proposals"]));
    log.length = 0;
    fireEvent.click(await screen.findByRole("button", { name: "Одобри" }));
    await waitFor(() => expect(log).toEqual(["approve", "layout", "history", "seating", "proposals"]));
  });
});

describe("couple look: state kept while the plan is replaced by the list", () => {
  it("keeps the side tab, the selected table and the zoom across План / Листа", async () => {
    renderPage(actions(), { look: "couple" });
    selectTable();
    fireEvent.click(screen.getByRole("tab", { name: "Детали за маса" }));
    expect(await screen.findByRole("heading", { name: "Маса 1" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Зумирај" }));
    const zoom = screen.getByTitle("Врати на 100%").textContent;
    fireEvent.click(screen.getByRole("button", { name: "Листа на маси" }));
    expect(screen.queryByRole("tab", { name: "Детали за маса" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "План" }));
    expect(screen.getByRole("tab", { name: "Детали за маса" })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("heading", { name: "Маса 1" })).toBeInTheDocument();
    expect(screen.getByTitle("Врати на 100%").textContent).toBe(zoom);
  });

  it("highlights a picked card only while the list is shown, and the venue toggle clears it", async () => {
    renderPage(actions());
    fireEvent.click(screen.getByRole("button", { name: "Сите маси" }));
    fireEvent.click(await screen.findByRole("button", { name: /Маса 2/ }));
    expect(screen.getByTestId("floor-plan-element-t2")).toHaveAttribute("data-highlighted", "true");
    fireEvent.click(screen.getByRole("button", { name: "Сите маси" }));
    fireEvent.click(screen.getByRole("button", { name: "Сите маси" }));
    expect(screen.getByTestId("floor-plan-element-t2")).not.toHaveAttribute("data-highlighted");
  });

  it("a guest chip dragged from the rail stops being 'dragging' on any pointer release", async () => {
    renderPage(actions(), { look: "couple" });
    selectTable();
    await screen.findByRole("button", { name: "Повлечи Игор Стојанов" });
    const chip = screen.getByTestId("guest-rail-row-g2");
    const grip = screen.getByRole("button", { name: "Повлечи Игор Стојанов" });
    fireEvent.pointerDown(grip);
    expect(chip.className).toContain("is-dragging");
    fireEvent.pointerUp(window);
    expect(chip.className).not.toContain("is-dragging");
    fireEvent.pointerDown(grip);
    expect(chip.className).toContain("is-dragging");
    fireEvent.pointerCancel(window);
    expect(chip.className).not.toContain("is-dragging");
  });
});

describe("couple look on a phone: sheets", () => {
  it("locks the body scroll while a sheet is open, closes on Escape, and restores the previous overflow", async () => {
    media = mockMedia(true);
    document.body.style.overflow = "scroll";
    renderPage(actions(), { look: "couple" });
    fireEvent.click(await screen.findByRole("button", { name: /Маса 1/ }));
    expect(await screen.findByRole("dialog", { name: "Седишта - Маса 1" })).toBeInTheDocument();
    expect(document.body.style.overflow).toBe("hidden");
    fireEvent.keyDown(document, { key: "Enter" });
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(document.body.style.overflow).toBe("scroll");
  });

  it("a sheet that is open when the screen turns wide stays 'open' underneath: hidden, scroll still locked, back on the next phone", async () => {
    media = mockMedia(true);
    renderPage(actions(), { look: "couple" });
    fireEvent.click(await screen.findByRole("button", { name: /Маса 2/ }));
    expect(await screen.findByRole("dialog", { name: "Седишта - Маса 2" })).toBeInTheDocument();
    media.set(false);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(document.body.style.overflow).toBe("hidden");
    media.set(true);
    expect(screen.getByRole("dialog", { name: "Седишта - Маса 2" })).toBeInTheDocument();
  });

  it("the matchMedia listener is removed on unmount, and the list view is the phone's start", async () => {
    media = mockMedia(true);
    const view = renderPage(actions(), { look: "couple" });
    expect(screen.getByRole("button", { name: "Маси" })).toHaveAttribute("aria-pressed", "true");
    expect(media.listeners.size).toBe(1);
    view.unmount();
    expect(media.listeners.size).toBe(0);
  });

  it("the venue look never reads matchMedia", () => {
    const spy = vi.fn(() => { throw new Error("no matchMedia in the venue look"); });
    const original = window.matchMedia;
    window.matchMedia = spy as unknown as typeof window.matchMedia;
    try {
      renderPage(actions());
    } finally {
      window.matchMedia = original;
    }
    expect(spy).not.toHaveBeenCalled();
  });

  it("guest picker: Escape closes it; picking a table closes it, seats the guest, and a failure reloads and says why", async () => {
    media = mockMedia(true);
    const a = actions({ saveTableSeats: vi.fn().mockRejectedValue(new Error("Друг уред зачува прв.")) });
    renderPage(a, { look: "couple" });
    fireEvent.click(await screen.findByRole("button", { name: "Гости" }));
    fireEvent.click(screen.getByRole("button", { name: /Игор Стојанов: 0 од 1 место/ }));
    expect(screen.getByRole("dialog", { name: "Маса за Игор Стојанов" })).toBeInTheDocument();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Игор Стојанов: 0 од 1 место/ }));
    const sheet = screen.getByRole("dialog", { name: "Маса за Игор Стојанов" });
    fireEvent.click(within(sheet).getByRole("button", { name: /Маса 2\s*4 слободни/ }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    await waitFor(() =>
      expect(a.saveTableSeats).toHaveBeenCalledWith("r1", "t2", [{ seatNumber: 1, guestId: "g2", guestName: null }], []),
    );
    await waitFor(() => expect(a.getRoomSeating).toHaveBeenCalledWith("e1", "r1"));
    // in the guest list view the notice shows above the list
    expect(await screen.findByText("Друг уред зачува прв.")).toBeInTheDocument();
  });

  it("changing table in the sheet's list view: the Гости view keeps its seat sheet closed state across План / Листа", async () => {
    media = mockMedia(true);
    renderPage(actions(), { look: "couple" });
    fireEvent.click(await screen.findByRole("button", { name: /Маса 1/ }));
    expect(await screen.findByRole("dialog")).toBeInTheDocument();
    // switching views does not close the sheet (it is only closed by Готово / scrim / Escape)
    fireEvent.click(screen.getByRole("button", { name: "Гости" }));
    expect(screen.getByRole("dialog", { name: "Седишта - Маса 1" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Готово" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });
});

describe("rendered DOM, recorded before the split", () => {
  const proposals = [pending, rejected];
  const full = () =>
    actions({
      listProposals: vi.fn().mockResolvedValue(proposals),
      listPresets: vi.fn().mockResolvedValue([preset]),
      loadPreset: vi.fn(),
      getHistoryState: vi.fn().mockResolvedValue({ canUndo: true, canRedo: true }),
      redo: vi.fn(),
      group: vi.fn(),
      ungroup: vi.fn(),
      approveProposal: vi.fn(),
      rejectProposal: vi.fn(),
      sendProposal: vi.fn(),
      getProposalDiff: vi.fn(),
      resetToBaseline: vi.fn(),
    });

  it("venue: plan, selected table with seats, proposals, presets", async () => {
    const { container } = renderPage(full(), { printLinks: { plan: "/p", qr: "/q" }, guestCountEstimate: 99 });
    await screen.findByLabelText("Избери зачуван план");
    await screen.findByRole("button", { name: "Историја на промени (1)" });
    selectTable();
    await screen.findByRole("heading", { name: "Маса 1" });
    expect(container).toMatchSnapshot();
  });

  it("venue: all tables list, group mode, view-only", async () => {
    const view = renderPage(full());
    await screen.findByLabelText("Избери зачуван план");
    fireEvent.click(screen.getByRole("button", { name: "Сите маси" }));
    fireEvent.click(screen.getByRole("button", { name: "+ Групирај маси" }));
    expect(view.container).toMatchSnapshot("list+group");
    view.again(full(), { viewOnly: true, viewOnlyNotice: "Само преглед" });
    expect(view.container).toMatchSnapshot("viewOnly");
  });

  it("venue: no history state, legacy undo", () => {
    const { container } = renderPage(actions());
    expect(container).toMatchSnapshot();
  });

  it("couple desktop: plan with guests tab, details tab, list, view-only", async () => {
    const a = full();
    const view = renderPage(a, { look: "couple", printLinks: { plan: "/p", qr: "/q" }, footer: <p>подножје</p>, logoUrl: null });
    await screen.findByRole("button", { name: "Историја на промени (1)" });
    selectTable();
    await screen.findByRole("heading", { name: "Маса 1" });
    expect(view.container).toMatchSnapshot("guests");
    fireEvent.click(screen.getByRole("tab", { name: "Детали за маса" }));
    expect(view.container).toMatchSnapshot("details");
    fireEvent.click(screen.getByRole("button", { name: "Листа на маси" }));
    expect(view.container).toMatchSnapshot("list");
    view.again(a, { look: "couple", viewOnly: true, viewOnlyNotice: "Само преглед" });
    expect(view.container).toMatchSnapshot("viewOnly");
  });

  it("couple phone: table list, seat sheet, guest list, guest picker", async () => {
    media = mockMedia(true);
    const view = renderPage(full(), { look: "couple" });
    await screen.findByRole("button", { name: "Историја на промени (1)" });
    expect(view.container).toMatchSnapshot("tables");
    fireEvent.click(screen.getByRole("button", { name: /Маса 1/ }));
    await screen.findByRole("dialog");
    expect(view.container).toMatchSnapshot("seatSheet");
    fireEvent.click(screen.getByRole("button", { name: "Готово" }));
    fireEvent.click(screen.getByRole("button", { name: "Гости" }));
    expect(view.container).toMatchSnapshot("guestList");
    fireEvent.click(screen.getByRole("button", { name: /Игор Стојанов: 0 од 1 место/ }));
    expect(view.container).toMatchSnapshot("guestPicker");
  });
});
