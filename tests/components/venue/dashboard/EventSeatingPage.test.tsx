import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { EventSeatingPage, type SeatingActions } from "@/components/venue/dashboard/EventSeatingPage";
import type { EventLayoutElement } from "@/lib/venue/floorplan";
import type { Room, TableType } from "@/lib/venue/rooms";
import type { RoomSeating } from "@/lib/seating/types";

vi.mock("next/link", () => ({ default: ({ children, href }: { children: React.ReactNode; href: string }) => <a href={href}>{children}</a> }));

const room = { id: "r1", venue_id: "v1", name: "Голема сала", width_cm: 2000, height_cm: 1500 } as Room;
const headType = { id: "tt2", room_id: "r1", name: "Правоаголна 12", shape: "rectangular", seats: 12, width_cm: 600, length_cm: 90, quantity: 2 } as TableType;
const tableType = { id: "tt1", room_id: "r1", name: "Round 4", shape: "round", seats: 4, width_cm: 150, length_cm: 150, quantity: 5 } as TableType;
const table: EventLayoutElement = {
  id: "t1", event_id: "e1", room_id: "r1", element_type: "table", table_type_id: "tt1",
  x_cm: 100, y_cm: 100, width_cm: 150, length_cm: 150, rotation_deg: 0, label: null,
};
const table2: EventLayoutElement = { ...table, id: "t2", x_cm: 400 };
const seating: RoomSeating = {
  tables: [{ elementId: "t1", label: null, number: 1, capacity: 4 }],
  seats: [{ elementId: "t1", seatNumber: 1, guestId: "g1", guestName: null, displayName: "Ана Петровска" }],
  guests: [{ id: "g1", fullName: "Ана Петровска", partySize: 1, seatsTaken: 1, side: null }],
};

function actions(overrides: Partial<SeatingActions> = {}): SeatingActions {
  return {
    listFixedElements: vi.fn().mockResolvedValue([]),
    listLayoutElements: vi.fn().mockResolvedValue([table]),
    initializeFromStandard: vi.fn().mockResolvedValue([table]),
    addElement: vi.fn(),
    moveElement: vi.fn().mockResolvedValue(table),
    resizeElement: vi.fn(),
    rotateElement: vi.fn(),
    deleteElement: vi.fn().mockResolvedValue(undefined),
    revertToStandard: vi.fn(),
    captureSnapshot: vi.fn(),
    undo: vi.fn(),
    getRoomSeating: vi.fn().mockResolvedValue(seating),
    saveTableSeats: vi.fn().mockResolvedValue(seating),
    ...overrides,
  };
}

function renderPage(a: SeatingActions, extra: Partial<Parameters<typeof EventSeatingPage>[0]> = {}) {
  render(
    <EventSeatingPage
      eventId="e1"
      eventName="Ана и Марко"
      room={room}
      initialFixedElements={[]}
      initialLayoutElements={[table]}
      initialTableTypes={[tableType]}
      initialSeating={seating}
      actions={a}
      skipInitialization
      {...extra}
    />,
  );
}

function selectTable() {
  fireEvent.pointerDown(screen.getByTestId("floor-plan-element-t1"), { clientX: 10, clientY: 10 });
  fireEvent.pointerUp(window, { clientX: 10, clientY: 10 });
}

beforeEach(() => {
  vi.restoreAllMocks();
});

describe("EventSeatingPage seat lists", () => {
  it("opens the table's numbered list when the table is selected, and saves it", async () => {
    const a = actions();
    renderPage(a);
    selectTable();
    expect(await screen.findByRole("heading", { name: "Маса 1" })).toBeInTheDocument();
    expect(screen.getByLabelText("Столче 1")).toHaveValue("Ана Петровска");
    fireEvent.change(screen.getByLabelText("Столче 2"), { target: { value: "Кум Горан" } });
    fireEvent.click(screen.getByRole("button", { name: "Зачувај" }));
    await waitFor(() =>
      expect(a.saveTableSeats).toHaveBeenCalledWith(
        "r1",
        "t1",
        [
          { seatNumber: 1, guestId: "g1", guestName: null },
          { seatNumber: 2, guestId: null, guestName: "Кум Горан" },
        ],
        [{ seatNumber: 1, guestId: "g1", guestName: null }],
      ),
    );
  });

  it("asks before deleting a table that has seated guests", async () => {
    const a = actions();
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    renderPage(a);
    selectTable();
    fireEvent.pointerDown(await screen.findByTestId("floor-plan-delete-t1"));
    expect(confirm).toHaveBeenCalledWith("Масата има 1 седнати гости. Нивните места ќе се ослободат.");
    expect(a.deleteElement).not.toHaveBeenCalled();

    confirm.mockReturnValue(true);
    fireEvent.pointerDown(screen.getByTestId("floor-plan-delete-t1"));
    await waitFor(() => expect(a.deleteElement).toHaveBeenCalledWith("t1"));
    await waitFor(() => expect(a.getRoomSeating).toHaveBeenCalled());
  });

  it("shows the list read-only for venue staff", async () => {
    renderPage(actions({ saveTableSeats: undefined }), { seatingReadOnly: true });
    selectTable();
    expect(await screen.findByText("Ана Петровска")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Зачувај" })).not.toBeInTheDocument();
  });

  it("venue staff see taken seats as «Зафатено» and no name or flag", async () => {
    const staffSeating: RoomSeating = {
      tables: seating.tables,
      seats: [{ elementId: "t1", seatNumber: 1, guestId: null, guestName: null, displayName: "Зафатено" }],
      guests: [],
      flags: [],
    };
    renderPage(actions({ saveTableSeats: undefined, getRoomSeating: vi.fn().mockResolvedValue(staffSeating) }), { seatingReadOnly: true, initialSeating: staffSeating });
    selectTable();
    expect((await screen.findAllByText("Зафатено")).length).toBeGreaterThan(0);
    expect(document.body.textContent).not.toMatch(/Петровска/);
  });

  it("shows all tables' lists and highlights the picked table on the plan", async () => {
    renderPage(actions());
    fireEvent.click(screen.getByRole("button", { name: "Сите маси" }));
    const card = await screen.findByRole("button", { name: /Маса 1/ });
    fireEvent.click(card);
    expect(screen.getByTestId("floor-plan-element-t1")).toHaveAttribute("data-highlighted", "true");
    fireEvent.click(screen.getByRole("button", { name: "Сите маси" }));
    expect(screen.queryByRole("region", { name: "Сите маси" })).not.toBeInTheDocument();
  });

  it("colours each table by how full it is and explains the colours", () => {
    renderPage(actions());
    const el = screen.getByTestId("floor-plan-element-t1");
    expect(el).toHaveAttribute("data-occupancy", "partial");
    expect(el).toHaveAttribute("fill", "#B7862B");
    expect(screen.getByText("1/4")).toBeInTheDocument();
    const legend = screen.getByRole("list", { name: "Легенда" });
    for (const label of ["Слободна", "Делумно пополнета", "Полна"]) expect(legend).toHaveTextContent(label);
  });

  it("undo and redo follow the server's history state", async () => {
    const a = actions({
      getHistoryState: vi.fn().mockResolvedValueOnce({ canUndo: false, canRedo: false }).mockResolvedValue({ canUndo: true, canRedo: true }),
      undo: vi.fn().mockResolvedValue([table]),
      redo: vi.fn().mockResolvedValue([table]),
    });
    renderPage(a);
    const undo = await screen.findByRole("button", { name: "← Врати" });
    await waitFor(() => expect(a.getHistoryState).toHaveBeenCalled());
    expect(undo).toBeDisabled();
    expect(screen.getByRole("button", { name: "Повтори →" })).toBeDisabled();

    fireEvent.pointerDown(screen.getByTestId("floor-plan-element-t1"), { clientX: 10, clientY: 10 });
    fireEvent.pointerMove(window, { clientX: 60, clientY: 10 });
    fireEvent.pointerUp(window, { clientX: 60, clientY: 10 });
    await waitFor(() => expect(undo).toBeEnabled());

    fireEvent.click(undo);
    await waitFor(() => expect(a.undo).toHaveBeenCalledWith("e1", "r1"));
    fireEvent.click(screen.getByRole("button", { name: "Повтори →" }));
    await waitFor(() => expect(a.redo).toHaveBeenCalledWith("e1", "r1"));

    fireEvent.keyDown(window, { key: "z", ctrlKey: true });
    await waitFor(() => expect(a.undo).toHaveBeenCalledTimes(2));
    fireEvent.keyDown(window, { key: "z", ctrlKey: true, shiftKey: true });
    await waitFor(() => expect(a.redo).toHaveBeenCalledTimes(2));
  });

  it("groups picked tables and draws one dashed outline with the summed seats", async () => {
    const grouped = [table, table2].map((t) => ({ ...t, group_id: "grp1" }));
    const a = actions({
      listLayoutElements: vi.fn().mockResolvedValue(grouped),
      group: vi.fn().mockResolvedValue(grouped),
      ungroup: vi.fn().mockResolvedValue([table, table2]),
      getHistoryState: vi.fn().mockResolvedValue({ canUndo: true, canRedo: false }),
    });
    renderPage(a, { initialLayoutElements: [table, table2] });
    fireEvent.click(screen.getByRole("button", { name: "+ Групирај маси" }));
    fireEvent.pointerDown(screen.getByTestId("floor-plan-element-t1"));
    fireEvent.pointerDown(screen.getByTestId("floor-plan-element-t2"));
    fireEvent.click(screen.getByRole("button", { name: "Групирај (2)" }));
    await waitFor(() => expect(a.group).toHaveBeenCalledWith("e1", "r1", ["t1", "t2"]));
    const outline = await screen.findByTestId("floor-plan-group-grp1");
    expect(outline.querySelector("rect")).toHaveAttribute("stroke-dasharray");
    expect(outline).toHaveTextContent("Група · 8 места");

    selectTable();
    fireEvent.click(await screen.findByRole("button", { name: "Разгрупирај" }));
    await waitFor(() => expect(a.ungroup).toHaveBeenCalledWith("e1", "r1", "grp1"));
  });

  it("adds a couple table, a head table and hall zones from the palette", async () => {
    const a = actions({ addElement: vi.fn().mockResolvedValue({ ...table, id: "new" }) });
    renderPage(a, { initialTableTypes: [tableType, headType] });
    fireEvent.click(screen.getByRole("button", { name: "+ Маса на младенците" }));
    await waitFor(() =>
      expect(a.addElement).toHaveBeenLastCalledWith(
        expect.objectContaining({ element_type: "table", table_role: "couple", table_type_id: "tt2", width_cm: 600, length_cm: 90 }),
      ),
    );
    fireEvent.click(screen.getByRole("button", { name: "+ Главна маса" }));
    await waitFor(() => expect(a.addElement).toHaveBeenLastCalledWith(expect.objectContaining({ table_role: "head", table_type_id: "tt2" })));
    fireEvent.click(screen.getByRole("button", { name: "+ Маса за музика/фотографи" }));
    await waitFor(() => expect(a.addElement).toHaveBeenLastCalledWith(expect.objectContaining({ table_role: "crew", table_type_id: "tt2" })));
    for (const [name, type] of [["+ Музика", "music"], ["+ Бина за сликање", "photo_stage"], ["+ Танц подиум", "dance_floor"], ["+ Шанк", "bar_movable"]]) {
      fireEvent.click(screen.getByRole("button", { name }));
      await waitFor(() => expect(a.addElement).toHaveBeenLastCalledWith(expect.objectContaining({ element_type: type })));
    }
    // A plain table no longer gets its type's name as a label.
    fireEvent.click(screen.getByRole("button", { name: /\+ Round 4/ }));
    await waitFor(() => expect(a.addElement).toHaveBeenLastCalledWith(expect.objectContaining({ table_type_id: "tt1", label: null, table_role: "guest" })));
  });

  it("renames a table", async () => {
    const a = actions({ relabelElement: vi.fn().mockResolvedValue({ ...table, label: "Кумови" }) });
    renderPage(a);
    selectTable();
    fireEvent.change(await screen.findByLabelText("Ознака на масата"), { target: { value: "Кумови" } });
    fireEvent.click(screen.getByRole("button", { name: "Зачувај ознака" }));
    await waitFor(() => expect(a.relabelElement).toHaveBeenCalledWith("t1", "Кумови"));
  });

  it("zooms the plan in and out", () => {
    renderPage(actions());
    const svg = screen.getByTestId("floor-plan-canvas");
    const base = Number(svg.getAttribute("width"));
    fireEvent.click(screen.getByRole("button", { name: "Зумирај" }));
    expect(Number(svg.getAttribute("width"))).toBeGreaterThan(base);
    fireEvent.click(screen.getByTitle("Врати на 100%"));
    expect(Number(svg.getAttribute("width"))).toBe(base);
    fireEvent.click(screen.getByRole("button", { name: "Одзумирај" }));
    expect(Number(svg.getAttribute("width"))).toBeLessThan(base);
  });

  it("links to the printable plan and QR cards", () => {
    renderPage(actions(), { printLinks: { plan: "/venue/events/e1/print/plan", qr: "/venue/events/e1/print/qr" } });
    expect(screen.getByRole("link", { name: "Печати план" })).toHaveAttribute("href", "/venue/events/e1/print/plan");
    expect(screen.getByRole("link", { name: "QR по маса" })).toHaveAttribute("href", "/venue/events/e1/print/qr");
  });

  it("after another device saved the table first, reloads the list and says why", async () => {
    const fresh: RoomSeating = {
      ...seating,
      seats: [{ elementId: "t1", seatNumber: 3, guestId: null, guestName: "Од друг уред", displayName: "Од друг уред" }],
    };
    const a = actions({
      saveTableSeats: vi.fn().mockRejectedValue(new Error("Листата е сменета на друг уред. Освежете ја и обидете се повторно.")),
      getRoomSeating: vi.fn().mockResolvedValue(fresh),
    });
    renderPage(a);
    selectTable();
    fireEvent.change(await screen.findByLabelText("Столче 2"), { target: { value: "Мој" } });
    fireEvent.click(screen.getByRole("button", { name: "Зачувај" }));
    expect(await screen.findByText("Листата е сменета на друг уред. Освежете ја и обидете се повторно.")).toBeInTheDocument();
    await waitFor(() => expect(screen.getByLabelText("Столче 3")).toHaveValue("Од друг уред"));
    expect(screen.getByLabelText("Столче 2")).toHaveValue("");
  });

  it("warns that reverting to the standard layout frees every seat in the hall, and that undo brings them back", async () => {
    const a = actions({ revertToStandard: vi.fn().mockResolvedValue([]), getHistoryState: vi.fn().mockResolvedValue({ canUndo: true, canRedo: false }) });
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    renderPage(a);
    fireEvent.click(screen.getByRole("button", { name: "Врати на стандарден распоред" }));
    expect(confirm).toHaveBeenCalledWith(
      "Стандардниот распоред ги ослободува сите места во салата (1 седнати гости). Можете да ги вратите со „← Врати“.",
    );
    expect(a.revertToStandard).not.toHaveBeenCalled();
  });

  it("hides the QR link when the plan has no QR printing", () => {
    renderPage(actions(), { printLinks: { plan: "/venue/events/e1/print/plan" } });
    expect(screen.getByRole("link", { name: "Печати план" })).toBeInTheDocument();
    expect(screen.queryByText("QR по маса")).not.toBeInTheDocument();
  });
});

describe("EventSeatingPage view-only (staff without a manager login, past events)", () => {
  it("hides every editing tool, keeps tables in place, and says why", async () => {
    const a = actions({ getHistoryState: vi.fn().mockResolvedValue({ canUndo: true, canRedo: false }), group: vi.fn(), relabelElement: vi.fn() });
    renderPage(a, { viewOnly: true, viewOnlyNotice: "Само преглед", printLinks: { plan: "/venue/events/e1/print/plan" } });

    expect(screen.getByRole("status")).toHaveTextContent("Само преглед");
    for (const name of ["+ Бина", "Врати на стандарден распоред", "+ Групирај маси", "← Врати", "Повтори →"]) {
      expect(screen.queryByRole("button", { name })).not.toBeInTheDocument();
    }
    expect(screen.queryByText(/\+ Round 4/)).not.toBeInTheDocument();
    // Looking around still works.
    expect(screen.getByRole("button", { name: "Сите маси" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Печати план" })).toBeInTheDocument();

    // A table can be selected to see who sits there, but not dragged,
    // rotated or relabelled, and its seat list is read-only.
    fireEvent.pointerDown(screen.getByTestId("floor-plan-element-t1"), { clientX: 10, clientY: 10 });
    fireEvent.pointerMove(window, { clientX: 300, clientY: 300 });
    fireEvent.pointerUp(window, { clientX: 300, clientY: 300 });
    expect(await screen.findByText("Ана Петровска")).toBeInTheDocument();
    expect(a.moveElement).not.toHaveBeenCalled();
    expect(screen.queryByTestId("floor-plan-rotate-t1")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Ознака на масата")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /зачувај/i })).not.toBeInTheDocument();

    fireEvent.keyDown(window, { key: "z", ctrlKey: true });
    expect(a.undo).not.toHaveBeenCalled();
  });
});

describe("EventSeatingPage guest-count mismatch flag (Project A §6)", () => {
  it("flags when the guest estimate exceeds the room's current capacity", () => {
    renderPage(actions(), { guestCountEstimate: 10 });
    expect(screen.getByText("Бројот на гости (10) го надминува капацитетот на тековниот распоред (4).")).toBeInTheDocument();
  });

  it("shows nothing when the estimate fits, or is unknown", () => {
    renderPage(actions(), { guestCountEstimate: 4 });
    expect(screen.queryByText(/го надминува капацитетот/)).not.toBeInTheDocument();
  });
});

describe("EventSeatingPage send/approve/reject (Project A §5)", () => {
  const proposal = {
    id: "p1",
    proposed_by: "venue" as const,
    status: "pending" as const,
    note: null,
    created_by: "Менаџер",
    created_at: "2026-11-02T10:00:00.000Z",
    responded_at: null,
    responded_by: null,
  };

  it("couple side: sends the draft via confirm, lists an incoming venue proposal and approves it", async () => {
    const a = actions({
      confirm: vi.fn().mockResolvedValue(undefined),
      listProposals: vi.fn().mockResolvedValue([proposal]),
      approveProposal: vi.fn().mockResolvedValue(undefined),
      rejectProposal: vi.fn().mockResolvedValue(undefined),
    });
    renderPage(a);

    expect(await screen.findByText(/Салата испрати распоред на 2\.11 11:00\./)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Испрати распоред на локалот" }));
    await waitFor(() => expect(a.confirm).toHaveBeenCalledWith("e1", "r1"));

    fireEvent.click(await screen.findByRole("button", { name: "Одобри" }));
    await waitFor(() => expect(a.approveProposal).toHaveBeenCalledWith("p1"));
  });

  it("venue side: sends the live layout via sendProposal and can reject an incoming couple proposal with a note", async () => {
    const coupleProposal = { ...proposal, proposed_by: "couple" as const, created_by: null };
    const a = actions({
      sendProposal: vi.fn().mockResolvedValue(coupleProposal),
      listProposals: vi.fn().mockResolvedValue([coupleProposal]),
      approveProposal: vi.fn().mockResolvedValue(undefined),
      rejectProposal: vi.fn().mockResolvedValue(undefined),
    });
    renderPage(a);

    expect(await screen.findByText(/Парот испрати распоред на 2\.11 11:00\./)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Испрати распоред на парот" }));
    await waitFor(() => expect(a.sendProposal).toHaveBeenCalledWith("e1", "r1"));

    fireEvent.click(await screen.findByRole("button", { name: "Одбиј" }));
    fireEvent.change(screen.getByPlaceholderText("Причина (опционално)"), { target: { value: "Премногу маси" } });
    fireEvent.click(screen.getByRole("button", { name: "Потврди одбивање" }));
    await waitFor(() => expect(a.rejectProposal).toHaveBeenCalledWith("p1", "Премногу маси"));
  });

  it("shows the couple's rejection note alongside a rejected proposal", async () => {
    const rejected = {
      ...proposal,
      status: "rejected" as const,
      responded_at: "2026-11-02T11:00:00.000Z",
      responded_by: null,
      note: "Не одговара на распоредот",
    };
    const a = actions({ sendProposal: vi.fn(), listProposals: vi.fn().mockResolvedValue([rejected]) });
    renderPage(a);

    // Answered proposals sit behind the history toggle.
    const toggle = await screen.findByRole("button", { name: "Историја на промени (1)" });
    expect(screen.queryByText(/Распоред од салата одбиен/)).not.toBeInTheDocument();
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByText(/Распоред од салата одбиен/)).toBeInTheDocument();
    expect(screen.getByText(/Не одговара на распоредот/)).toBeInTheDocument();
  });

  it("hides the whole send/approve/reject block in view-only mode", () => {
    const a = actions({
      confirm: vi.fn(),
      listProposals: vi.fn().mockResolvedValue([proposal]),
    });
    renderPage(a, { viewOnly: true, viewOnlyNotice: "Само преглед" });
    expect(screen.queryByRole("button", { name: /Испрати распоред/ })).not.toBeInTheDocument();
  });
});

describe("EventSeatingPage proposal diff preview (fix #3)", () => {
  const proposal = {
    id: "p1",
    proposed_by: "venue" as const,
    status: "pending" as const,
    note: null,
    created_by: "Менаџер",
    created_at: "2026-11-02T10:00:00.000Z",
    responded_at: null,
    responded_by: null,
  };
  // Distinct ids from the live layout's own "t1" (defined at the top of this
  // file), so counting floor-plan-element-pt1/pt2 below isn't muddied by the
  // live canvas rendering its own "t1" alongside these preview panes.
  const before = [{ id: "pt1", element_type: "table" as const, table_type_id: "tt1", x_cm: 0, y_cm: 0, width_cm: 150, length_cm: 150, rotation_deg: 0, label: null, group_id: null, table_role: "guest" as const }];
  const after = [
    before[0],
    { id: "pt2", element_type: "table" as const, table_type_id: "tt1", x_cm: 300, y_cm: 0, width_cm: 150, length_cm: 150, rotation_deg: 0, label: null, group_id: null, table_role: "guest" as const },
  ];

  it("shows no toggle without actions.getProposalDiff", async () => {
    renderPage(actions({ confirm: vi.fn(), listProposals: vi.fn().mockResolvedValue([proposal]) }));
    await screen.findByText(/Салата испрати распоред на/);
    expect(screen.queryByRole("button", { name: "Прегледај промени" })).not.toBeInTheDocument();
  });

  it("fetches and shows the before/after preview once, toggling it open and closed", async () => {
    const getProposalDiff = vi.fn().mockResolvedValue({ before, after });
    const a = actions({ confirm: vi.fn(), listProposals: vi.fn().mockResolvedValue([proposal]), getProposalDiff });
    renderPage(a);

    fireEvent.click(await screen.findByRole("button", { name: "Прегледај промени" }));
    await waitFor(() => expect(getProposalDiff).toHaveBeenCalledWith("p1"));
    expect(await screen.findByText("Пред")).toBeInTheDocument();
    expect(screen.getByText("Предложено")).toBeInTheDocument();
    // Both tables render on the "after" side; only the original on "before".
    expect(screen.getAllByTestId("floor-plan-element-pt1")).toHaveLength(2);
    expect(screen.getAllByTestId("floor-plan-element-pt2")).toHaveLength(1);

    fireEvent.click(screen.getByRole("button", { name: "Сокриј промени" }));
    expect(screen.queryByText("Пред")).not.toBeInTheDocument();

    // Reopening doesn't re-fetch: already cached from the first expand.
    fireEvent.click(screen.getByRole("button", { name: "Прегледај промени" }));
    await screen.findByText("Пред");
    expect(getProposalDiff).toHaveBeenCalledTimes(1);
  });

  it("shows an error if the diff fails to load", async () => {
    const a = actions({
      confirm: vi.fn(),
      listProposals: vi.fn().mockResolvedValue([proposal]),
      getProposalDiff: vi.fn().mockRejectedValue(new Error("boom")),
    });
    renderPage(a);
    fireEvent.click(await screen.findByRole("button", { name: "Прегледај промени" }));
    expect(await screen.findByText("Не успеа вчитувањето на промените.")).toBeInTheDocument();
  });
});

describe("EventSeatingPage logo watermark (Project C)", () => {
  it("passes logoUrl through to the floor plan, and renders no watermark without one", () => {
    renderPage(actions(), { logoUrl: "https://cdn.example/logo.png" });
    expect(screen.getByTestId("floor-plan-watermark")).toHaveAttribute("href", "https://cdn.example/logo.png");
  });

  it("renders no watermark when logoUrl is absent", () => {
    renderPage(actions());
    expect(screen.queryByTestId("floor-plan-watermark")).not.toBeInTheDocument();
  });
});

describe("EventSeatingPage guest rail (fix #2)", () => {
  const twoTableSeating: RoomSeating = {
    tables: [
      { elementId: "t1", label: null, number: 1, capacity: 4 },
      { elementId: "t2", label: null, number: 2, capacity: 4 },
    ],
    seats: [{ elementId: "t1", seatNumber: 1, guestId: "g1", guestName: null, displayName: "Ана Петровска" }],
    guests: [
      { id: "g1", fullName: "Ана Петровска", partySize: 1, seatsTaken: 1, side: null },
      { id: "g2", fullName: "Марко Стојанов", partySize: 1, seatsTaken: 0, side: null },
    ],
  };

  function setupTwoTables(overrides: Partial<SeatingActions> = {}) {
    const a = actions({
      listLayoutElements: vi.fn().mockResolvedValue([table, table2]),
      initializeFromStandard: vi.fn().mockResolvedValue([table, table2]),
      getRoomSeating: vi.fn().mockResolvedValue(twoTableSeating),
      moveSeat: vi.fn().mockResolvedValue(twoTableSeating),
      ...overrides,
    });
    renderPage(a, { initialLayoutElements: [table, table2], initialSeating: twoTableSeating });
    return a;
  }

  it("assigns an unseated guest dragged from the rail (no `from`)", async () => {
    const a = setupTwoTables();
    selectTable();
    expect(await screen.findByRole("heading", { name: "Маса 1" })).toBeInTheDocument();
    fireEvent.pointerDown(screen.getByRole("button", { name: "Повлечи Марко Стојанов" }));
    fireEvent.pointerUp(screen.getByTestId("seat-row-2"));
    await waitFor(() =>
      expect(a.moveSeat).toHaveBeenCalledWith("r1", "g2", { elementId: "t1", seatNumber: 2 }, undefined),
    );
  });

  it("moves an already-seated guest to a different table", async () => {
    const a = setupTwoTables();
    fireEvent.pointerDown(screen.getByTestId("floor-plan-element-t2"), { clientX: 10, clientY: 10 });
    fireEvent.pointerUp(window, { clientX: 10, clientY: 10 });
    expect(await screen.findByRole("heading", { name: "Маса 2" })).toBeInTheDocument();
    fireEvent.pointerDown(screen.getByRole("button", { name: "Повлечи Ана Петровска" }));
    fireEvent.pointerUp(screen.getByTestId("seat-row-1"));
    await waitFor(() =>
      expect(a.moveSeat).toHaveBeenCalledWith(
        "r1",
        "g1",
        { elementId: "t2", seatNumber: 1 },
        { elementId: "t1", seatNumber: 1 },
      ),
    );
  });

  it("shows a conflict notice and reloads when the drop fails", async () => {
    setupTwoTables({
      moveSeat: vi.fn().mockRejectedValue(new Error("Столчето е зафатено. Освежете.")),
    });
    selectTable();
    await screen.findByRole("heading", { name: "Маса 1" });
    fireEvent.pointerDown(screen.getByRole("button", { name: "Повлечи Марко Стојанов" }));
    fireEvent.pointerUp(screen.getByTestId("seat-row-2"));
    expect(await screen.findByText("Столчето е зафатено. Освежете.")).toBeInTheDocument();
  });

  it("has no rail for venue staff (no actions.moveSeat, no guest list from the server)", async () => {
    const staffSeating: RoomSeating = { ...twoTableSeating, guests: [] };
    renderPage(actions({ moveSeat: undefined, saveTableSeats: undefined }), {
      seatingReadOnly: true,
      initialLayoutElements: [table, table2],
      initialSeating: staffSeating,
    });
    selectTable();
    await screen.findByText("Ана Петровска");
    expect(screen.queryByLabelText("Пребарај гостин")).not.toBeInTheDocument();
  });

  it("a read-only seating view cannot start a drag even when moveSeat and the guest list are there", async () => {
    const a = actions({
      listLayoutElements: vi.fn().mockResolvedValue([table, table2]),
      getRoomSeating: vi.fn().mockResolvedValue(twoTableSeating),
      moveSeat: vi.fn().mockResolvedValue(twoTableSeating),
      saveTableSeats: undefined,
    });
    renderPage(a, {
      seatingReadOnly: true,
      initialLayoutElements: [table, table2],
      initialSeating: twoTableSeating,
    });
    selectTable();
    expect(await screen.findByRole("heading", { name: "Маса 1" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Повлечи / })).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Пребарај гостин")).not.toBeInTheDocument();
    expect(a.moveSeat).not.toHaveBeenCalled();
  });
});
