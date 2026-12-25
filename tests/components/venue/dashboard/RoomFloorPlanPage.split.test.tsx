import { describe, it, expect, vi, beforeEach } from "vitest";
import type { FixedElement } from "@/lib/venue/floorplan";
import { render, screen, fireEvent, waitFor, act } from "@testing-library/react";
import type { Room, TableType } from "@/lib/venue/rooms";
import type { RoomLayoutElement } from "@/lib/venue/floorplan";

const lib = vi.hoisted(() => ({
  addFixedElement: vi.fn(),
  addRoomLayoutElement: vi.fn(),
  listFixedElements: vi.fn(),
  listRoomLayoutElements: vi.fn(),
}));
const presetsLib = vi.hoisted(() => ({
  listRoomPresets: vi.fn(),
  saveRoomPreset: vi.fn(),
}));
// 0189/0190: every change to the hall goes through a manager route
// (rooms-client); adds and table types reach the old spies below.
const apiLib = vi.hoisted(() => ({
  addRoomElementViaApi: vi.fn(),
  updateRoomElementViaApi: vi.fn(),
  updateRoomViaApi: vi.fn(),
  unlockLayoutViaApi: vi.fn(),
  restoreRoomViaApi: vi.fn(),
  createTableTypeViaApi: vi.fn(),
  updateTableTypeViaApi: vi.fn(),
  saveRoomPresetViaApi: vi.fn(),
  deleteRoomViaApi: vi.fn(),
  deleteRoomElementViaApi: vi.fn(),
  deleteTableTypeViaApi: vi.fn(),
  loadRoomPresetViaApi: vi.fn(),
  roomLayoutStepViaApi: vi.fn(),
}));
const historyLib = vi.hoisted(() => ({
  recordAroundRoom: vi.fn((_roomId: string, edit: () => Promise<unknown>) => edit()),
  roomHistoryStepState: vi.fn(),
}));
const elevation = vi.hoisted(() => ({ managerName: "Тест Менаџер" as string | null, isOwner: false }));
const profileLib = vi.hoisted(() => ({ getVenueLogoUrl: vi.fn() }));
const router = vi.hoisted(() => ({ push: vi.fn(), refresh: vi.fn() }));
const roomsLib = vi.hoisted(() => ({
  listTableTypes: vi.fn(),
  upsertTableType: vi.fn(),
  updateTableType: vi.fn(),
  seatsAffectedByTableType: vi.fn(),
  updateRoomDetails: vi.fn(),
  roomUsage: vi.fn(),
}));

vi.mock("@/lib/venue/floorplan", async (importOriginal) => ({ ...(await importOriginal<object>()), ...lib }));
vi.mock("@/lib/venue/rooms", async (importOriginal) => ({ ...(await importOriginal<object>()), ...roomsLib }));
vi.mock("@/lib/venue/room-presets", () => presetsLib);
vi.mock("@/lib/venue/room-layout-history", () => historyLib);
vi.mock("@/lib/venue/rooms-client", () => apiLib);
vi.mock("@/lib/venue/venue-profile", () => profileLib);
vi.mock("@/components/venue/shell/ManagerElevationContext", async () => ({
  ManagerElevationContext: (await import("react")).createContext(null),
  useManagerElevation: () => ({ managerName: elevation.managerName, isOwner: elevation.isOwner, token: elevation.managerName ? "test-token" : null }),
  useManagerToken: () => (elevation.managerName ? "test-token" : null),
}));
vi.mock("next/link", () => ({ default: ({ children, href }: { children: React.ReactNode; href: string }) => <a href={href}>{children}</a> }));
vi.mock("next/navigation", () => ({ useRouter: () => router }));

import { RoomFloorPlanPage } from "@/components/venue/dashboard/RoomFloorPlanPage";

const room = { id: "r1", venue_id: "v1", name: "Голема сала", width_cm: 2000, height_cm: 1500 } as Room;
const otherRoom = { id: "r2", venue_id: "v1", name: "Тераса", width_cm: 1000, height_cm: 900 } as Room;
const round = { id: "tt1", room_id: "r1", name: "Округла 10", shape: "round", seats: 10, width_cm: 180, length_cm: 180, quantity: 41 } as TableType;
const rect = { id: "tt2", room_id: "r1", name: "Главна 12", shape: "rectangular", seats: 12, width_cm: 600, length_cm: 90, quantity: 1 } as TableType;

function el(id: string, extra: Partial<RoomLayoutElement>): RoomLayoutElement {
  return {
    id, room_id: "r1", element_type: "table", table_type_id: "tt1", x_cm: 0, y_cm: 0, width_cm: 180, length_cm: 180,
    rotation_deg: 0, label: null, created_at: `2027-01-01T00:00:0${id.slice(-1)}Z`, table_role: "guest", ...extra,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  elevation.managerName = "Тест Менаџер";
  elevation.isOwner = false;
  lib.listFixedElements.mockResolvedValue([]);
  lib.listRoomLayoutElements.mockResolvedValue([]);
  lib.addFixedElement.mockResolvedValue({ id: "f1" });
  lib.addRoomLayoutElement.mockResolvedValue({ id: "n1" });
  apiLib.unlockLayoutViaApi.mockResolvedValue(undefined);
  roomsLib.upsertTableType.mockResolvedValue({ id: "tt3", room_id: "r1", name: "Нова-6", shape: "round", seats: 6, width_cm: 120, length_cm: 120, quantity: 2 });
  roomsLib.listTableTypes.mockResolvedValue([round, rect]);
  roomsLib.updateRoomDetails.mockResolvedValue({ ...room, name: "Нова сала" });
  apiLib.deleteRoomViaApi.mockResolvedValue(undefined);
  apiLib.deleteTableTypeViaApi.mockResolvedValue(undefined);
  apiLib.deleteRoomElementViaApi.mockResolvedValue(undefined);
  roomsLib.seatsAffectedByTableType.mockResolvedValue(0);
  roomsLib.roomUsage.mockResolvedValue({ events: 0, reservations: 0 });
  presetsLib.listRoomPresets.mockResolvedValue([]);
  profileLib.getVenueLogoUrl.mockResolvedValue(null);
  historyLib.recordAroundRoom.mockImplementation((_roomId: string, edit: () => Promise<unknown>) => edit());
  historyLib.roomHistoryStepState.mockResolvedValue({ canUndo: false, canRedo: false });
  apiLib.addRoomElementViaApi.mockImplementation((_roomId: string, element: { kind: string }) =>
    element.kind === "fixed" ? lib.addFixedElement(element) : lib.addRoomLayoutElement(element),
  );
  apiLib.createTableTypeViaApi.mockImplementation((input: unknown) => roomsLib.upsertTableType(input));
  apiLib.updateTableTypeViaApi.mockImplementation((id: string, input: unknown) => roomsLib.updateTableType(id, input));
  apiLib.updateRoomViaApi.mockImplementation((_id: string, patch: unknown) => roomsLib.updateRoomDetails(patch));
  apiLib.saveRoomPresetViaApi.mockImplementation((roomId: string, name: string) => presetsLib.saveRoomPreset(roomId, name));
  vi.stubGlobal("confirm", vi.fn(() => true));
});

function renderPage(layout: RoomLayoutElement[] = []) {
  return render(ui({ initialLayoutElements: layout }));
}

// Characterization of what the component split must not change: state that
// survives hidden sections, request order, effect/listener behaviour, which
// error is cleared by which action.
function ui(props: Partial<React.ComponentProps<typeof RoomFloorPlanPage>> = {}) {
  return (
    <RoomFloorPlanPage
      venueId="v1"
      room={room}
      rooms={[room, otherRoom]}
      initialFixedElements={[]}
      initialLayoutElements={[]}
      initialTableTypes={[round, rect]}
      {...props}
    />
  );
}
const fixedWall = { id: "f9", room_id: "r1", element_type: "wall", x_cm: 1900, y_cm: 0, width_cm: 100, height_cm: 20, rotation_deg: 0, label: null } as unknown as FixedElement;

async function unlockNow() {
  const code = screen.getByLabelText(/Отклучи фиксен распоред/);
  fireEvent.change(code, { target: { value: "1234" } });
  fireEvent.submit(code.closest("form")!);
  await screen.findByLabelText("Ширина (м)");
}

describe("RoomFloorPlanPage split guards", () => {
  describe("undo/redo keyboard shortcuts", () => {
    beforeEach(() => apiLib.roomLayoutStepViaApi.mockResolvedValue({ elements: [], fixed: [] }));

    it("Ctrl/Cmd+Z undoes, Shift+Ctrl+Z redoes, with preventDefault", async () => {
      renderPage();
      await screen.findByRole("button", { name: "← Назад" });
      const ev = new KeyboardEvent("keydown", { key: "z", ctrlKey: true, cancelable: true, bubbles: true });
      act(() => { window.dispatchEvent(ev); });
      expect(ev.defaultPrevented).toBe(true);
      await waitFor(() => expect(apiLib.roomLayoutStepViaApi).toHaveBeenLastCalledWith("r1", "undo", "test-token"));
      act(() => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "Z", metaKey: true, shiftKey: true, bubbles: true })); });
      await waitFor(() => expect(apiLib.roomLayoutStepViaApi).toHaveBeenLastCalledWith("r1", "redo", "test-token"));
    });

    it("is ignored for a plain staff session and after unmount (listener removed)", () => {
      elevation.managerName = null;
      const { unmount } = renderPage();
      fireEvent.keyDown(window, { key: "z", ctrlKey: true });
      expect(apiLib.roomLayoutStepViaApi).not.toHaveBeenCalled();
      unmount();
      elevation.managerName = "Тест Менаџер";
      fireEvent.keyDown(window, { key: "z", ctrlKey: true });
      expect(apiLib.roomLayoutStepViaApi).not.toHaveBeenCalled();
    });

    it("typing in an input or textarea does not trigger it; plain z and Ctrl+X do not either", async () => {
      renderPage();
      await screen.findByRole("button", { name: "← Назад" });
      fireEvent.click(screen.getByRole("button", { name: "Преименувај просторија" }));
      fireEvent.keyDown(screen.getByLabelText("Име на просторијата"), { key: "z", ctrlKey: true });
      fireEvent.keyDown(window, { key: "z" });
      fireEvent.keyDown(window, { key: "x", ctrlKey: true });
      expect(apiLib.roomLayoutStepViaApi).not.toHaveBeenCalled();
    });

    it("uses the current token and replaces the elements with the undo result", async () => {
      apiLib.roomLayoutStepViaApi.mockResolvedValue({ elements: [el("t9", {})], fixed: [] });
      renderPage();
      await screen.findByRole("button", { name: "← Назад" });
      fireEvent.keyDown(window, { key: "z", ctrlKey: true });
      expect(await screen.findByTestId("floor-plan-element-t9")).toBeInTheDocument();
      expect(historyLib.roomHistoryStepState).toHaveBeenCalledTimes(2);
    });

    it("clears the previous history error when the next undo starts; redo error text differs", async () => {
      historyLib.roomHistoryStepState.mockResolvedValue({ canUndo: true, canRedo: true });
      apiLib.roomLayoutStepViaApi.mockRejectedValueOnce({}).mockResolvedValueOnce({ elements: [], fixed: [] });
      renderPage();
      const redo = await screen.findByRole("button", { name: "Напред →" });
      await waitFor(() => expect(redo).not.toBeDisabled());
      fireEvent.click(redo);
      expect(await screen.findByText("Не успеа повторувањето. Обидете се повторно.")).toBeInTheDocument();
      fireEvent.click(screen.getByRole("button", { name: "← Назад" }));
      await waitFor(() => expect(screen.queryByText("Не успеа повторувањето. Обидете се повторно.")).not.toBeInTheDocument());
    });
  });

  describe("unlock and room size", () => {
    it("a wrong password shows the message; the right one swaps the form for the size form; Заклучи swaps back", async () => {
      apiLib.unlockLayoutViaApi.mockRejectedValueOnce(new Error("Погрешна лозинка."));
      renderPage();
      const code = screen.getByLabelText(/Отклучи фиксен распоред/);
      fireEvent.change(code, { target: { value: "x" } });
      fireEvent.submit(code.closest("form")!);
      expect(await screen.findByText(/Погрешна лозинка/)).toBeInTheDocument();
      expect(apiLib.unlockLayoutViaApi).toHaveBeenCalledWith("x", "test-token");
      fireEvent.submit(code.closest("form")!);
      await screen.findByLabelText("Ширина (м)");
      expect(screen.getByLabelText("Ширина (м)")).toHaveValue(20);
      expect(screen.queryByText(/Погрешна лозинка/)).not.toBeInTheDocument();
      expect(screen.queryByText(/Големина на просторијата:/)).not.toBeInTheDocument();
      fireEvent.click(screen.getByRole("button", { name: "Заклучи" }));
      expect(screen.getByLabelText(/Отклучи фиксен распоред/)).toHaveValue("");
      expect(screen.getByText(/Големина на просторијата: 20 м × 15 м/)).toBeInTheDocument();
    });

    it("saves new dimensions, updates the badge and refits the zoom; the saved note goes away on the next submit", async () => {
      const { container } = renderPage();
      await unlockNow();
      fireEvent.click(screen.getByRole("button", { name: "Намали" }));
      expect(container.querySelector<HTMLElement>(".qb-canvas-zoom")!.style.transform).toBe("scale(0.85)");
      fireEvent.change(screen.getByLabelText("Ширина (м)"), { target: { value: "25" } });
      fireEvent.submit(screen.getByRole("button", { name: "Зачувај големина" }).closest("form")!);
      await waitFor(() => expect(roomsLib.updateRoomDetails).toHaveBeenCalledWith({ width_cm: 2500, height_cm: 1500 }));
      expect(apiLib.updateRoomViaApi).toHaveBeenCalledWith("r1", { width_cm: 2500, height_cm: 1500 }, "test-token");
      expect(await screen.findByText("Големината е зачувана.")).toBeInTheDocument();
      expect(screen.getByText(/25 м × 15 м/)).toBeInTheDocument();
      // jsdom has no layout, so fit gives the same value as the first fit (scale(1)).
      expect(container.querySelector<HTMLElement>(".qb-canvas-zoom")!.style.transform).toBe("scale(1)");
      roomsLib.updateRoomDetails.mockRejectedValueOnce(new Error("Серверот одби."));
      fireEvent.submit(screen.getByRole("button", { name: "Зачувај големина" }).closest("form")!);
      expect(await screen.findByText("Серверот одби.")).toBeInTheDocument();
      expect(screen.queryByText("Големината е зачувана.")).not.toBeInTheDocument();
    });

    it("fits the zoom to the frame width once on open and once per size save, not again because the width changed", async () => {
      // jsdom has no layout, so give the canvas frame a width that is read
      // from a list: 300px on open, 600px for the fit after the save, then 200px
      // for any further read (which a second fit would use).
      const widths = [300, 600, 200];
      const reads: number[] = [];
      const proto = Element.prototype;
      const original = Object.getOwnPropertyDescriptor(proto, "clientWidth")!;
      Object.defineProperty(proto, "clientWidth", {
        configurable: true,
        get(this: Element) {
          if (!this.classList.contains("rp-canvas-wrap")) return 0;
          const w = widths[Math.min(reads.length, widths.length - 1)];
          reads.push(w);
          return w;
        },
      });
      try {
        const { container } = renderPage();
        const scale = () => container.querySelector<HTMLElement>(".qb-canvas-zoom")!.style.transform;
        // 20 m = 800px in 300px: 0.38
        expect(scale()).toBe("scale(0.37)");
        expect(reads).toEqual([300]);
        await unlockNow();
        fireEvent.change(screen.getByLabelText("Ширина (м)"), { target: { value: "25" } });
        fireEvent.submit(screen.getByRole("button", { name: "Зачувај големина" }).closest("form")!);
        expect(await screen.findByText("Големината е зачувана.")).toBeInTheDocument();
        // 25 m = 1000px in 600px: 0.6, taken by the save and by nothing else
        expect(scale()).toBe("scale(0.6)");
        expect(reads).toEqual([300, 600]);
      } finally {
        Object.defineProperty(proto, "clientWidth", original);
      }
    });

    it("refuses invalid sizes and sizes that would leave elements outside, without a request", async () => {
      const placed = [el("t1", { x_cm: 1500, y_cm: 0 }), el("t2", { x_cm: 1000, y_cm: 0 })];
      lib.listRoomLayoutElements.mockResolvedValue(placed);
      renderPage(placed);
      await unlockNow();
      fireEvent.change(screen.getByLabelText("Ширина (м)"), { target: { value: "0" } });
      fireEvent.submit(screen.getByRole("button", { name: "Зачувај големина" }).closest("form")!);
      expect(await screen.findByText("Внесете важечка ширина и длабочина.")).toBeInTheDocument();
      fireEvent.change(screen.getByLabelText("Ширина (м)"), { target: { value: "12" } });
      fireEvent.submit(screen.getByRole("button", { name: "Зачувај големина" }).closest("form")!);
      expect(await screen.findByText(/1 елемент би останал надвор од просторијата/)).toBeInTheDocument();
      expect(screen.queryByText("Внесете важечка ширина и длабочина.")).not.toBeInTheDocument();
      fireEvent.change(screen.getByLabelText("Ширина (м)"), { target: { value: "5" } });
      fireEvent.submit(screen.getByRole("button", { name: "Зачувај големина" }).closest("form")!);
      expect(await screen.findByText(/2 елементи би останале надвор/)).toBeInTheDocument();
      expect(apiLib.updateRoomViaApi).not.toHaveBeenCalled();
    });

    it("de-elevating drops the unlock; the typed password and size inputs survive while hidden", async () => {
      const view = render(ui());
      await unlockNow();
      fireEvent.change(screen.getByLabelText("Ширина (м)"), { target: { value: "30" } });
      elevation.managerName = null;
      view.rerender(ui());
      expect(screen.queryByLabelText(/Отклучи фиксен распоред/)).not.toBeInTheDocument();
      expect(screen.queryByLabelText("Ширина (м)")).not.toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Заклучи" })).not.toBeInTheDocument();
      elevation.managerName = "Тест Менаџер";
      view.rerender(ui());
      expect(screen.getByLabelText(/Отклучи фиксен распоред/)).toBeInTheDocument();
      await unlockNow();
      expect(screen.getByLabelText("Ширина (м)")).toHaveValue(30);
    });
  });

  describe("state survives hidden sections and new props", () => {
    it("preset choice, preset name and an open tile menu survive the manager toggling off and on", async () => {
      presetsLib.listRoomPresets.mockResolvedValue([{ id: "p1", room_id: "r1", name: "Стандарден", created_at: "x", updated_at: "x" }]);
      const view = render(ui());
      fireEvent.change(await screen.findByLabelText("Зачувани планови"), { target: { value: "p1" } });
      await unlockNow();
      fireEvent.change(screen.getByLabelText(/Зачувај го тековниот распоред/), { target: { value: "Мој" } });
      fireEvent.click(screen.getByRole("button", { name: /Округла 10 \(/ }));
      fireEvent.click(screen.getByRole("menuitem", { name: "Избриши" }));
      elevation.managerName = null;
      view.rerender(ui());
      expect(screen.queryByLabelText("Зачувани планови")).not.toBeInTheDocument();
      elevation.managerName = "Тест Менаџер";
      view.rerender(ui());
      expect(screen.getByLabelText("Зачувани планови")).toHaveValue("p1");
      expect(screen.getByRole("menuitem", { name: "Да, избриши" })).toBeInTheDocument();
      await unlockNow();
      expect(screen.getByLabelText(/Зачувај го тековниот распоред/)).toHaveValue("Мој");
    });

    it("an open rename form stays visible and keeps its text when the manager logs out", async () => {
      const view = render(ui());
      fireEvent.click(screen.getByRole("button", { name: "Преименувај просторија" }));
      fireEvent.change(screen.getByLabelText("Име на просторијата"), { target: { value: "Измена" } });
      elevation.managerName = null;
      view.rerender(ui());
      expect(screen.getByLabelText("Име на просторијата")).toHaveValue("Измена");
      expect(screen.queryByRole("button", { name: "Преименувај просторија" })).not.toBeInTheDocument();
    });

    it("reopening the rename form resets the inputs from the room and clears its error", async () => {
      apiLib.updateRoomViaApi.mockRejectedValueOnce(new Error("Не оди."));
      render(ui());
      fireEvent.click(screen.getByRole("button", { name: "Преименувај просторија" }));
      fireEvent.change(screen.getByLabelText("Име на просторијата"), { target: { value: "Измена" } });
      fireEvent.submit(screen.getByRole("button", { name: "Зачувај" }).closest("form")!);
      expect(await screen.findByText("Не оди.")).toBeInTheDocument();
      fireEvent.click(screen.getByRole("button", { name: "Откажи" }));
      expect(screen.getByText("Не оди.")).toBeInTheDocument();
      fireEvent.click(screen.getByRole("button", { name: "Преименувај просторија" }));
      expect(screen.queryByText("Не оди.")).not.toBeInTheDocument();
      expect(screen.getByLabelText("Име на просторијата")).toHaveValue("Голема сала");
    });

    it("new props with the same room id do not reset elements, size or table types; a new room id refetches", async () => {
      const view = render(ui({ initialLayoutElements: [el("t1", {})] }));
      expect(screen.getByTestId("floor-plan-element-t1")).toBeInTheDocument();
      lib.listRoomLayoutElements.mockClear();
      view.rerender(ui({
        room: { ...room, width_cm: 3000, height_cm: 1000 },
        initialLayoutElements: [el("t2", {})],
        initialTableTypes: [rect],
      }));
      expect(screen.getByTestId("floor-plan-element-t1")).toBeInTheDocument();
      expect(screen.queryByTestId("floor-plan-element-t2")).not.toBeInTheDocument();
      expect(screen.getByText("20 м × 15 м")).toBeInTheDocument();
      expect(screen.getByRole("button", { name: /Округла 10 \(/ })).toBeInTheDocument();
      expect(lib.listRoomLayoutElements).not.toHaveBeenCalled();
      view.rerender(ui({ room: { ...room, id: "r2" } }));
      await waitFor(() => expect(lib.listFixedElements).toHaveBeenLastCalledWith("r2"));
    });

    it("mounts with a fresh fetch of fixed, layout, presets and history in that order", async () => {
      renderPage();
      await waitFor(() => expect(historyLib.roomHistoryStepState).toHaveBeenCalledWith("r1"));
      const order = [lib.listFixedElements, lib.listRoomLayoutElements, presetsLib.listRoomPresets, historyLib.roomHistoryStepState].map((f) => f.mock.invocationCallOrder[0]);
      expect([...order].sort((a, b) => a - b)).toEqual(order);
      expect(profileLib.getVenueLogoUrl).toHaveBeenCalledWith("v1");
    });
  });

  describe("adding and editing elements", () => {
    it("add: request, then refetch in order, then the new element is selected; the next action clears the error", async () => {
      lib.addRoomLayoutElement.mockResolvedValueOnce({ id: "n1" });
      lib.listRoomLayoutElements.mockResolvedValue([el("n1", { element_type: "music", table_type_id: null })]);
      renderPage();
      await waitFor(() => expect(historyLib.roomHistoryStepState).toHaveBeenCalled());
      historyLib.roomHistoryStepState.mockClear();
      fireEvent.click(screen.getByRole("button", { name: "Музика" }));
      expect(await screen.findByTestId("floor-plan-delete-n1")).toBeInTheDocument();
      const add = apiLib.addRoomElementViaApi.mock.invocationCallOrder[0];
      expect(apiLib.addRoomElementViaApi).toHaveBeenCalledWith("r1", expect.objectContaining({ kind: "movable", element_type: "music", width_cm: 200, length_cm: 150 }), "test-token");
      expect(add).toBeLessThan(lib.listFixedElements.mock.invocationCallOrder.at(-1)!);
      expect(historyLib.roomHistoryStepState).toHaveBeenCalledTimes(1);

      lib.addRoomLayoutElement.mockRejectedValueOnce({});
      fireEvent.click(screen.getByRole("button", { name: "Бина" }));
      expect(await screen.findByText("Не успеа додавањето на елементот. Обидете се повторно.")).toBeInTheDocument();
      fireEvent.click(screen.getByRole("button", { name: "Шанк" }));
      await waitFor(() => expect(screen.queryByText("Не успеа додавањето на елементот. Обидете се повторно.")).not.toBeInTheDocument());
    });

    it("refuses a table of a type whose quantity is used up, without a request", async () => {
      renderPage([el("t1", { table_type_id: "tt2", table_role: "guest" })]);
      fireEvent.click(screen.getByRole("button", { name: /Главна 12 \(/ }));
      expect(screen.getByRole("menuitem", { name: "Користи во распоредот" })).toBeDisabled();
      fireEvent.click(screen.getByRole("menuitem", { name: "Користи во распоредот" }));
      expect(apiLib.addRoomElementViaApi).not.toHaveBeenCalled();
    });

    it("using a table type closes its menu; a failed decoration add keeps the modal open and closes it on success", async () => {
      renderPage();
      fireEvent.click(screen.getByRole("button", { name: /Округла 10 \(/ }));
      fireEvent.click(screen.getByRole("menuitem", { name: "Користи во распоредот" }));
      expect(screen.queryByRole("menu")).not.toBeInTheDocument();
      await waitFor(() => expect(lib.addRoomLayoutElement).toHaveBeenCalled());

      lib.addRoomLayoutElement.mockRejectedValueOnce({});
      fireEvent.click(screen.getByRole("button", { name: "Друго" }));
      fireEvent.click(screen.getByRole("tab", { name: "Декорација (без столчиња)" }));
      fireEvent.change(screen.getByLabelText(/^Име/), { target: { value: "Лампиони" } });
      fireEvent.click(screen.getByRole("button", { name: "Додај" }));
      expect(await screen.findByText("Не успеа додавањето на елементот. Обидете се повторно.")).toBeInTheDocument();
      expect(screen.getByRole("tab", { name: "Декорација (без столчиња)" })).toBeInTheDocument();
      fireEvent.click(screen.getByRole("button", { name: "Додај" }));
      await waitFor(() => expect(screen.queryByRole("tab", { name: "Декорација (без столчиња)" })).not.toBeInTheDocument());
      fireEvent.click(screen.getByRole("button", { name: "Друго" }));
      expect(screen.getByRole("tab", { name: "Декорација (без столчиња)", selected: true })).toBeInTheDocument();
    });

    it("deleting a selected element calls the route with its kind, clears the selection and refetches", async () => {
      lib.listRoomLayoutElements.mockResolvedValue([el("t1", {})]);
      renderPage([el("t1", {})]);
      fireEvent.pointerDown(await screen.findByTestId("floor-plan-element-t1"));
      lib.listRoomLayoutElements.mockResolvedValue([]);
      fireEvent.pointerDown(await screen.findByTestId("floor-plan-delete-t1"));
      await waitFor(() => expect(apiLib.deleteRoomElementViaApi).toHaveBeenCalledWith("r1", "t1", "test-token", "movable"));
      await waitFor(() => expect(screen.queryByTestId("floor-plan-element-t1")).not.toBeInTheDocument());
    });

    it("a failed element delete shows its error", async () => {
      apiLib.deleteRoomElementViaApi.mockRejectedValueOnce({});
      lib.listFixedElements.mockResolvedValue([fixedWall]);
      lib.listRoomLayoutElements.mockResolvedValue([el("t1", {})]);
      render(ui({ initialFixedElements: [fixedWall], initialLayoutElements: [el("t1", {})] }));
      fireEvent.pointerDown(await screen.findByTestId("floor-plan-element-t1"));
      fireEvent.pointerDown(await screen.findByTestId("floor-plan-delete-t1"));
      expect(await screen.findByText("Не успеа бришењето на елементот. Обидете се повторно.")).toBeInTheDocument();
    });

    it("a drag sends the move, resize and rotate requests with the right kind; a locked fixed element sends nothing", async () => {
      lib.listFixedElements.mockResolvedValue([fixedWall]);
      lib.listRoomLayoutElements.mockResolvedValue([el("t1", {})]);
      apiLib.updateRoomElementViaApi.mockResolvedValue(undefined);
      render(ui({ initialFixedElements: [fixedWall], initialLayoutElements: [el("t1", {})] }));
      const node = await screen.findByTestId("floor-plan-element-t1");
      fireEvent.pointerDown(node, { clientX: 0, clientY: 0 });
      fireEvent.pointerMove(window, { clientX: 40, clientY: 40 });
      fireEvent.pointerUp(window);
      await waitFor(() => expect(apiLib.updateRoomElementViaApi).toHaveBeenCalledWith("r1", "t1", "movable", expect.objectContaining({ x_cm: expect.any(Number), y_cm: expect.any(Number) }), "test-token"));
      lib.listFixedElements.mockClear();
      fireEvent.pointerDown(await screen.findByTestId("floor-plan-resize-t1"), { clientX: 0, clientY: 0 });
      fireEvent.pointerMove(window, { clientX: 40, clientY: 40 });
      fireEvent.pointerUp(window);
      await waitFor(() => expect(apiLib.updateRoomElementViaApi).toHaveBeenCalledWith("r1", "t1", "movable", { width_cm: expect.any(Number), length_cm: expect.any(Number) }, "test-token"));
      await waitFor(() => expect(lib.listFixedElements).toHaveBeenCalled());
      apiLib.updateRoomElementViaApi.mockClear();
      fireEvent.pointerDown(screen.getByTestId("floor-plan-element-f9"), { clientX: 0, clientY: 0 });
      fireEvent.pointerMove(window, { clientX: 40, clientY: 40 });
      fireEvent.pointerUp(window);
      await new Promise((r) => setTimeout(r, 20));
      expect(apiLib.updateRoomElementViaApi).not.toHaveBeenCalled();
    });

    it.each([
      ["Намали", 0.7],
      ["Зголеми", 1.3],
    ])("a dragged table stays under the pointer after zooming (%s to %s)", async (button, zoom) => {
      lib.listRoomLayoutElements.mockResolvedValue([el("t1", {})]);
      apiLib.updateRoomElementViaApi.mockResolvedValue(undefined);
      const { container } = renderPage([el("t1", {})]);
      const node = await screen.findByTestId("floor-plan-element-t1");
      fireEvent.click(screen.getByRole("button", { name: "Ресетирај зум" }));
      fireEvent.click(screen.getByRole("button", { name: button }));
      fireEvent.click(screen.getByRole("button", { name: button }));
      expect(container.querySelector<HTMLElement>(".qb-canvas-zoom")!.style.transform).toBe(`scale(${zoom})`);
      // 300 cm right and 200 cm down, as they measure on screen at this zoom
      fireEvent.pointerDown(node, { clientX: 0, clientY: 0 });
      fireEvent.pointerMove(window, { clientX: 300 * 0.4 * zoom, clientY: 200 * 0.4 * zoom });
      fireEvent.pointerUp(window);
      await waitFor(() =>
        expect(apiLib.updateRoomElementViaApi).toHaveBeenCalledWith("r1", "t1", "movable", { x_cm: expect.closeTo(300, 6), y_cm: expect.closeTo(200, 6) }, "test-token"),
      );
    });

    it("a failed move shows its own error", async () => {
      lib.listRoomLayoutElements.mockResolvedValue([el("t1", {})]);
      apiLib.updateRoomElementViaApi.mockRejectedValueOnce({});
      renderPage([el("t1", {})]);
      fireEvent.pointerDown(await screen.findByTestId("floor-plan-element-t1"), { clientX: 0, clientY: 0 });
      fireEvent.pointerMove(window, { clientX: 40, clientY: 40 });
      fireEvent.pointerUp(window);
      expect(await screen.findByText("Не успеа поместувањето на елементот. Обидете се повторно.")).toBeInTheDocument();
    });

    it("a failed table-type delete shows its own error below the palette error", async () => {
      apiLib.deleteTableTypeViaApi.mockRejectedValueOnce({});
      renderPage();
      fireEvent.click(screen.getByRole("button", { name: /Округла 10 \(/ }));
      fireEvent.click(screen.getByRole("menuitem", { name: "Избриши" }));
      fireEvent.click(screen.getByRole("menuitem", { name: "Да, избриши" }));
      expect(await screen.findByText("Не успеа бришењето на видот маса. Обидете се повторно.")).toBeInTheDocument();
      expect(screen.getByRole("menu")).toBeInTheDocument();
    });

    it("clicking outside the menu closes it and forgets a pending delete confirmation", () => {
      renderPage();
      fireEvent.click(screen.getByRole("button", { name: /Округла 10 \(/ }));
      fireEvent.click(screen.getByRole("menuitem", { name: "Избриши" }));
      fireEvent.mouseDown(document.body);
      fireEvent.click(screen.getByRole("button", { name: /Округла 10 \(/ }));
      expect(screen.getByRole("menuitem", { name: "Користи во распоредот" })).toBeInTheDocument();
    });
  });

  describe("presets", () => {
    it("clears the previous preset error/saved note when the next action starts", async () => {
      presetsLib.saveRoomPreset.mockResolvedValue({ id: "p1" });
      renderPage();
      await unlockNow();
      fireEvent.submit(screen.getByRole("button", { name: "Зачувај план" }).closest("form")!);
      expect(await screen.findByText("Внесете име за планот.")).toBeInTheDocument();
      fireEvent.change(screen.getByLabelText(/Зачувај го тековниот распоред/), { target: { value: "А" } });
      fireEvent.submit(screen.getByRole("button", { name: "Зачувај план" }).closest("form")!);
      expect(await screen.findByText("Планот е зачуван.")).toBeInTheDocument();
      expect(screen.queryByText("Внесете име за планот.")).not.toBeInTheDocument();
      expect(screen.getByLabelText(/Зачувај го тековниот распоред/)).toHaveValue("");
      fireEvent.submit(screen.getByRole("button", { name: "Зачувај план" }).closest("form")!);
      await waitFor(() => expect(screen.queryByText("Планот е зачуван.")).not.toBeInTheDocument());
    });

    it("a loaded plan refetches elements, presets and history", async () => {
      presetsLib.listRoomPresets.mockResolvedValue([{ id: "p1", room_id: "r1", name: "С", created_at: "x", updated_at: "x" }]);
      apiLib.loadRoomPresetViaApi.mockResolvedValue(undefined);
      renderPage();
      fireEvent.change(await screen.findByLabelText("Зачувани планови"), { target: { value: "p1" } });
      lib.listFixedElements.mockClear(); historyLib.roomHistoryStepState.mockClear();
      fireEvent.click(screen.getByRole("button", { name: "Вчитај план" }));
      await waitFor(() => expect(historyLib.roomHistoryStepState).toHaveBeenCalledTimes(1));
      expect(lib.listFixedElements).toHaveBeenCalledTimes(1);
    });
  });

  describe("archive, delete confirmation, fullscreen", () => {
    it("a failed restore shows its error and re-enables the button", async () => {
      apiLib.restoreRoomViaApi.mockRejectedValueOnce({});
      render(ui({ room: { ...room, archived_at: "2026-11-01T10:00:00Z" } }));
      fireEvent.click(screen.getByRole("button", { name: "Врати" }));
      expect(await screen.findByText("Не успеа враќањето на просторијата. Обидете се повторно.")).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Врати" })).not.toBeDisabled();
    });

    it("a failed delete shows its error; cancelling hides the confirmation; a failed usage lookup falls back to the plain question", async () => {
      roomsLib.roomUsage.mockRejectedValueOnce(new Error("x"));
      apiLib.deleteRoomViaApi.mockRejectedValueOnce({});
      renderPage();
      fireEvent.click(screen.getByRole("button", { name: "Избриши просторија" }));
      expect(await screen.findByText("Да се избрише просторијата?")).toBeInTheDocument();
      fireEvent.click(screen.getByRole("button", { name: "Да, избриши" }));
      expect(await screen.findByText("Не успеа бришењето на просторијата. Обидете се повторно.")).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Да, избриши" })).not.toBeDisabled();
      fireEvent.click(screen.getByRole("button", { name: "Откажи" }));
      expect(screen.queryByText("Да се избрише просторијата?")).not.toBeInTheDocument();
      fireEvent.click(screen.getByRole("button", { name: "Избриши просторија" }));
      expect(screen.queryByText("Не успеа бришењето на просторијата. Обидете се повторно.")).not.toBeInTheDocument();
    });

    it("a browser without full screen, as Safari on an iPhone, gets no button for it", () => {
      renderPage();
      expect(screen.getByRole("button", { name: "Цела сала" })).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Цел екран" })).not.toBeInTheDocument();
    });

    it("fullscreen follows the document event for its own wrapper only, and shows a second toolbar", () => {
      Object.defineProperty(document, "fullscreenEnabled", { configurable: true, value: true });
      const { container } = renderPage();
      const wrap = container.querySelector<HTMLElement>(".rp-canvas-wrap")!;
      const request = vi.fn();
      (wrap as unknown as { requestFullscreen: () => void }).requestFullscreen = request;
      fireEvent.click(screen.getByRole("button", { name: "Цел екран" }));
      expect(request).toHaveBeenCalled();
      expect(container.querySelector(".rp-fullscreen-toolbar")).toBeNull();
      Object.defineProperty(document, "fullscreenElement", { configurable: true, get: () => document.body });
      act(() => { document.dispatchEvent(new Event("fullscreenchange")); });
      expect(container.querySelector(".rp-fullscreen-toolbar")).toBeNull();
      Object.defineProperty(document, "fullscreenElement", { configurable: true, get: () => wrap });
      act(() => { document.dispatchEvent(new Event("fullscreenchange")); });
      expect(container.querySelector(".rp-fullscreen-toolbar")).not.toBeNull();
      expect(screen.getAllByRole("button", { name: "Излез од цел екран" })).toHaveLength(2);
      fireEvent.click(container.querySelector(".rp-fullscreen-toolbar")!.querySelector('button[aria-label="Зголеми"]')!);
      expect(container.querySelector<HTMLElement>(".qb-canvas-zoom")!.style.transform).toBe("scale(1.15)");
      delete (document as unknown as { fullscreenElement?: unknown }).fullscreenElement;
      delete (document as unknown as { fullscreenEnabled?: unknown }).fullscreenEnabled;
    });
  });
});
