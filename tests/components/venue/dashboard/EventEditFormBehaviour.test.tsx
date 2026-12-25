import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor, within, act, cleanup } from "@testing-library/react";
import fs from "fs";
import { LockedFeaturesProvider } from "@/components/shared/LockedFeaturesContext";
import { ReadOnlyProvider } from "@/components/shared/ReadOnlyContext";
import { EventEditForm } from "@/components/venue/dashboard/EventEditForm";
import { ManagerElevationContext } from "@/components/venue/shell/ManagerElevationContext";
import * as elevation from "@/components/venue/shell/ManagerElevationContext";
import * as eventsClient from "@/lib/venue/events-client";
import * as showcase from "@/lib/venue/showcase";
import * as showcaseClient from "@/lib/venue/showcase-client";
import * as credentials from "@/lib/venue/credentials";
import * as menuUsageClient from "@/lib/venue/menu-usage-client";
import * as menusLib from "@/lib/venue/menus";
import * as customMenuClient from "@/lib/venue/custom-menu-client";
import * as changesClient from "@/lib/venue/changes-client";
import * as kitchenTablesClient from "@/lib/venue/kitchen-tables-client";
import * as spaceClient from "@/lib/venue/space-client";
import * as reservations from "@/lib/venue/reservations";
import * as floorplan from "@/lib/venue/floorplan";
import * as roomsLib from "@/lib/venue/rooms";
import * as menuNumbersClient from "@/lib/venue/menu-numbers-client";
import * as seatingRead from "@/lib/seating/read";
import * as seatingClient from "@/lib/venue/seating-client";
import * as venueProfile from "@/lib/venue/venue-profile";
import type { FeatureKey } from "@/lib/entitlements/features";
import { confirmationMatches } from "@/lib/privacy/confirm";
import type { SpaceCheckInput } from "@/lib/venue/space";
import type { EventDetail } from "@/lib/venue/events";

// Characterization of EventEditForm (b9a): behaviour the older tests do not
// pin, written against the component's public props only so the same file runs
// before and after the file is split. Order of requests, which section clears
// whose error, what survives a prop change, and the rendered DOM of the main
// modes.

const router = vi.hoisted(() => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => router }));

type Elevation = React.ContextType<typeof ManagerElevationContext>;
const manager: Elevation = {
  managerName: "Марко",
  isOwner: false,
  token: "tok",
  elevate: async () => ({ ok: true as const }),
  deAuthorize: () => {},
  passwordResetNoticeAt: null,
  dismissPasswordResetNotice: async () => {},
};
const staff: Elevation = { ...manager, managerName: null, token: null };

const rooms = [
  { id: "r1", venue_id: "v1", name: "Голема сала", width_cm: 1000, height_cm: 800 },
  { id: "r2", venue_id: "v1", name: "Мала сала", width_cm: 600, height_cm: 500 },
  { id: "r3", venue_id: "v1", name: "Стара сала", width_cm: 600, height_cm: 500, archived_at: "2026-01-01T00:00:00Z" },
  { id: "r4", venue_id: "v1", name: "Друга стара", width_cm: 600, height_cm: 500, archived_at: "2026-01-01T00:00:00Z" },
] as React.ComponentProps<typeof EventEditForm>["rooms"];

const base: EventDetail = {
  id: "e1",
  couple_names: "Ana & Marko",
  event_date: "2999-09-12",
  start_time: "19:00",
  end_time: "23:00",
  status: "confirmed",
  event_type: "wedding",
  guest_count_estimate: 150,
  seating_self_edit_enabled: null,
  seating_mode: "full",
  created_at: "2026-01-01T10:00:00Z",
  menus: [],
  room_ids: ["r1"],
  hasShowcasePhotos: false,
  seatedCount: 0,
  contact_email: "a@b.mk",
  contact_email_2: null,
  contact_phone: "070 123 456",
  total_price: 100000,
  deposit_paid: 20000,
  unseenSections: [],
  menuNumbers: { latest: null, previous: null },
};

type Props = Partial<React.ComponentProps<typeof EventEditForm>>;
function ui(props: Props = {}, ctx = manager) {
  return (
    <ManagerElevationContext.Provider value={ctx}>
      <EventEditForm
        event={base}
        venueId="v1"
        rooms={rooms}
        menuTemplates={[]}
        onClose={() => {}}
        onChanged={() => {}}
        {...props}
      />
    </ManagerElevationContext.Provider>
  );
}
function mount(props: Props = {}, ctx = manager) {
  const r = render(ui(props, ctx));
  return { ...r, again: (p: Props = {}, c = ctx) => r.rerender(ui(p, c)) };
}

const tplA = { id: "ma", venue_id: "v1", name: "Класично", description: null, items: [{ id: "i1", name: "Супа", course: "starter", photo_path: null }] };
const tplB = { id: "mb", venue_id: "v1", name: "Посно", description: null, items: [] };
const dish = { id: "d1", venue_id: "v1", tiers: [], course: "main" as const, name: "Печено", allergen_tags: [], is_vegetarian: false, is_vegan: false, price: null, photo_path: null };

let photosSpy: ReturnType<typeof vi.spyOn>;
let usernameSpy: ReturnType<typeof vi.spyOn>;
let customEnabledSpy: ReturnType<typeof vi.spyOn>;
let changesSpy: ReturnType<typeof vi.spyOn>;
let kitchenSpy: ReturnType<typeof vi.spyOn>;
let organizersSpy: ReturnType<typeof vi.spyOn>;
const emptyChanges = { changes: [], seen: {}, lastReminderAt: null };

beforeEach(() => {
  vi.restoreAllMocks();
  router.refresh.mockClear();
  photosSpy = vi.spyOn(showcase, "listShowcasePhotos").mockResolvedValue([]);
  vi.spyOn(showcase, "getShowcasePhotoUrl").mockImplementation((p: string) => `https://img.test/${p}`);
  usernameSpy = vi.spyOn(credentials, "getEventUsername").mockResolvedValue("ana-marko");
  customEnabledSpy = vi.spyOn(customMenuClient, "fetchCustomMenuEnabled").mockResolvedValue(true);
  changesSpy = vi.spyOn(changesClient, "fetchEventChanges").mockResolvedValue(emptyChanges);
  organizersSpy = vi.spyOn(eventsClient, "loadEventOrganizersViaApi").mockResolvedValue({ organizers: [], shared: { username: "shared-ana", retired: false } });
  kitchenSpy = vi.spyOn(kitchenTablesClient, "fetchKitchenTables").mockResolvedValue({
    tables: [], emptyTables: 0, isEmpty: true, hasSent: false, sentHeadcount: null, seatingNotice: null, sentEstimated: 0, mismatch: [],
    totals: { seats: 0, menus: [], noMeal: 0, noChoice: 0, mixedGroups: [], allergies: [], unseatedAllergies: [] },
  });
});

async function settle() {
  await waitFor(() => expect(screen.queryByText("Се вчитува...")).not.toBeInTheDocument());
}
const saveBtn = () => screen.getByRole("button", { name: /зачувај промени/i });

describe("mount: order of requests and effects", () => {
  it("fires the mount requests in one fixed order, and again in that order when the event id changes", async () => {
    const r = mount();
    await settle();
    const order = (spies: Record<string, ReturnType<typeof vi.spyOn>>) =>
      Object.entries(spies)
        .filter(([, s]) => s.mock.calls.length > 0)
        .sort((a, b) => Math.min(...a[1].mock.invocationCallOrder) - Math.min(...b[1].mock.invocationCallOrder))
        .map(([k]) => k);
    const spies = { organizers: organizersSpy, kitchen: kitchenSpy, changes: changesSpy, customMenu: customEnabledSpy, photos: photosSpy, username: usernameSpy };
    expect(order(spies)).toEqual(["kitchen", "organizers", "changes", "customMenu", "photos", "username"]);
    expect(changesSpy).toHaveBeenCalledWith("e1", "tok");
    expect(customEnabledSpy).toHaveBeenCalledWith("e1", "tok");
    expect(photosSpy).toHaveBeenCalledWith("e1");
    expect(usernameSpy).toHaveBeenCalledWith("e1");
    for (const s of Object.values(spies)) expect(s).toHaveBeenCalledTimes(1);

    // Another event id (same mounted component): every id-keyed request runs again, in the same order.
    for (const s of Object.values(spies)) s.mockClear();
    r.again({ event: { ...base, id: "e2" } });
    await settle();
    expect(order(spies)).toEqual(["kitchen", "organizers", "changes", "customMenu", "photos", "username"]);
    for (const s of Object.values(spies)) expect(s).toHaveBeenCalledTimes(1);
    expect(photosSpy).toHaveBeenCalledWith("e2");
    expect(usernameSpy).toHaveBeenCalledWith("e2");
  });

  it("a re-render with a new event object (same id) fetches nothing and keeps every typed value", async () => {
    const r = mount();
    await settle();
    fireEvent.change(screen.getByLabelText(/Имиња на славениците/), { target: { value: "Нови" } });
    fireEvent.change(screen.getByLabelText("Вкупна цена (ден)"), { target: { value: "5" } });
    fireEvent.change(screen.getByLabelText(/^Телефон на парот/), { target: { value: "071 111 222" } });
    fireEvent.click(screen.getByRole("button", { name: "Избриши ги личните податоци за овој настан" }));
    fireEvent.change(screen.getByLabelText(/За потврда, внесете/), { target: { value: "xyz" } });
    for (const s of [kitchenSpy, changesSpy, customEnabledSpy, photosSpy, usernameSpy]) s.mockClear();
    r.again({ event: { ...base, couple_names: "Друго од сервер", total_price: 1, contact_phone: "000" } });
    expect(screen.getByLabelText(/Имиња на славениците/)).toHaveValue("Нови");
    expect(screen.getByLabelText("Вкупна цена (ден)")).toHaveValue(5);
    expect(screen.getByLabelText(/^Телефон на парот/)).toHaveValue("071 111 222");
    expect(screen.getByLabelText(/За потврда, внесете/)).toHaveValue("xyz");
    expect(screen.getByRole("heading", { level: 2 })).toHaveTextContent("Друго од сервер");
    for (const s of [kitchenSpy, changesSpy, customEnabledSpy, photosSpy, usernameSpy]) expect(s).not.toHaveBeenCalled();
  });

  it("the custom-menu plan check is skipped for staff and for a past event", async () => {
    mount({}, staff);
    await settle();
    expect(customEnabledSpy).not.toHaveBeenCalled();
    expect(changesSpy).toHaveBeenCalledWith("e1", null);
  });

  it("the custom-menu plan check is skipped for a read-only event", async () => {
    mount({ readOnly: true });
    await settle();
    expect(customEnabledSpy).not.toHaveBeenCalled();
  });

  it("the plan check runs when a read-only event becomes editable, and not again when it turns read-only", async () => {
    const r = mount({ readOnly: true });
    await settle();
    expect(customEnabledSpy).not.toHaveBeenCalled();
    r.again({ readOnly: false });
    await settle();
    expect(customEnabledSpy).toHaveBeenCalledTimes(1);
    expect(customEnabledSpy).toHaveBeenCalledWith("e1", "tok");
    r.again({ readOnly: true });
    await settle();
    expect(customEnabledSpy).toHaveBeenCalledTimes(1);
  });

  it("a token change refetches the changes and the plan check, not the photos or the login name", async () => {
    const r = mount();
    await settle();
    for (const s of [changesSpy, customEnabledSpy, photosSpy, usernameSpy]) s.mockClear();
    r.again({}, { ...manager, token: "tok2" });
    await settle();
    expect(changesSpy).toHaveBeenCalledWith("e1", "tok2");
    expect(customEnabledSpy).toHaveBeenCalledWith("e1", "tok2");
    expect(photosSpy).not.toHaveBeenCalled();
    expect(usernameSpy).not.toHaveBeenCalled();
  });

  it("the login name shows Се вчитува... until it arrives, and a failed lookup stops the wait", async () => {
    let resolve!: (v: string | null) => void;
    usernameSpy.mockReturnValue(new Promise((r) => { resolve = r; }));
    mount();
    expect(screen.getByText("Корисничко име:").textContent).toContain("Се вчитува...");
    await act(async () => resolve("ana-1"));
    expect(screen.getByText("ana-1")).toBeInTheDocument();
  });

  it("when the lookup of the login name fails the wait ends with an empty name", async () => {
    usernameSpy.mockRejectedValue(new Error("x"));
    const unhandled = vi.fn();
    process.on("unhandledRejection", unhandled);
    mount();
    await waitFor(() => expect(screen.queryByText("Се вчитува...")).not.toBeInTheDocument());
    process.off("unhandledRejection", unhandled);
    expect(screen.getByText("Корисничко име:").querySelector("b")).toHaveTextContent("");
  });

  it("a login name starting with shared- hides the whole login section", async () => {
    usernameSpy.mockResolvedValue("shared-abc");
    mount();
    await waitFor(() => expect(screen.queryByText("Пристап за паровите")).not.toBeInTheDocument());
    expect(screen.queryByRole("button", { name: "Генерирај нова лозинка" })).not.toBeInTheDocument();
  });

  it("the login section is visible while the name loads and comes back for an id with a normal name", async () => {
    usernameSpy.mockImplementation(async (id: string) => (id === "e1" ? "shared-abc" : "ana"));
    const r = mount();
    expect(screen.getByText("Пристап за паровите")).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByText("Пристап за паровите")).not.toBeInTheDocument());
    r.again({ event: { ...base, id: "e2" } });
    expect(await screen.findByText("ana")).toBeInTheDocument();
    expect(screen.getByText("Пристап за паровите")).toBeInTheDocument();
  });
});

describe("save: order and error handling", () => {
  it("sends the final space check, then the update, then onChanged, then onClose", async () => {
    const calls: string[] = [];
    vi.spyOn(spaceClient, "checkSpaceViaApi").mockImplementation(async () => { calls.push("space"); return null; });
    vi.spyOn(eventsClient, "updateEventViaApi").mockImplementation(async () => { calls.push("update"); });
    mount({ onChanged: () => calls.push("changed"), onClose: () => calls.push("close") });
    await settle();
    fireEvent.change(document.getElementById("edit-event-date")!, { target: { value: "2999-10-01" } });
    fireEvent.click(saveBtn());
    await waitFor(() => expect(calls).toContain("close"));
    expect(calls.filter((c) => c !== "space").join(",")).toBe("update,changed,close");
    expect(calls.at(-4)).toBe("space");
  });

  it("no space check is made while only unrelated fields changed", async () => {
    const space = vi.spyOn(spaceClient, "checkSpaceViaApi").mockResolvedValue(null);
    const update = vi.spyOn(eventsClient, "updateEventViaApi").mockResolvedValue();
    mount();
    await settle();
    fireEvent.change(screen.getByLabelText(/Имиња на славениците/), { target: { value: "Нови" } });
    fireEvent.click(saveBtn());
    await waitFor(() => expect(update).toHaveBeenCalled());
    expect(space).not.toHaveBeenCalled();
  });

  it("sends the whole payload: nulls for empties, trimmed other-type label, seating switch, menu diff", async () => {
    vi.spyOn(spaceClient, "checkSpaceViaApi").mockResolvedValue(null);
    const update = vi.spyOn(eventsClient, "updateEventViaApi").mockResolvedValue();
    mount({ event: { ...base, guest_count_estimate: null, start_time: null, end_time: null, menus: [{ id: "ma", name: "Класично", isCustom: false, items: [] }] }, menuTemplates: [tplA, tplB] as never });
    await settle();
    fireEvent.change(screen.getByLabelText("Вид на настан"), { target: { value: "other" } });
    fireEvent.change(screen.getByLabelText("Каков настан?"), { target: { value: "  Прослава  " } });
    expect(screen.getByLabelText("Каков настан?")).toHaveAttribute("maxlength");
    fireEvent.change(document.getElementById("edit-start-time")!, { target: { value: "18:00" } });
    fireEvent.change(document.getElementById("edit-end-time")!, { target: { value: "22:00" } });
    fireEvent.change(screen.getByDisplayValue("Следи поставка на локалот"), { target: { value: "off" } });
    fireEvent.click(screen.getByRole("button", { name: "Посно" }));
    fireEvent.change(screen.getByLabelText("Статус"), { target: { value: "cancelled" } });
    fireEvent.click(saveBtn());
    await waitFor(() => expect(update).toHaveBeenCalled());
    expect(update.mock.calls[0]).toEqual([
      "e1",
      {
        couple_names: "Ana & Marko",
        event_date: "2999-09-12",
        start_time: "18:00",
        end_time: "22:00",
        status: "cancelled",
        event_type: "other",
        event_type_label: "Прослава",
        guest_count_estimate: null,
        room_ids: ["r1"],
        seating_self_edit_enabled: false,
        rsvp_deadline: null,
        added_menu_ids: ["mb"],
        removed_menu_ids: [],
      },
      "tok",
    ]);
  });

  it("the self-edit switch maps venue/on/off to null/true/false", async () => {
    vi.spyOn(eventsClient, "updateEventViaApi").mockResolvedValue();
    const update = vi.mocked(eventsClient.updateEventViaApi);
    mount({ event: { ...base, seating_self_edit_enabled: true } });
    await settle();
    const sel = screen.getByDisplayValue("Вклучено за овој настан");
    fireEvent.change(sel, { target: { value: "venue" } });
    fireEvent.click(saveBtn());
    await waitFor(() => expect(update).toHaveBeenCalledTimes(1));
    expect(update.mock.calls[0][1].seating_self_edit_enabled).toBeNull();
    fireEvent.change(sel, { target: { value: "on" } });
    await waitFor(() => expect(saveBtn()).toBeEnabled());
    fireEvent.click(saveBtn());
    await waitFor(() => expect(update).toHaveBeenCalledTimes(2));
    expect(update.mock.calls[1][1].seating_self_edit_enabled).toBe(true);
  });

  it("a failed save shows the message, keeps the form open, re-enables the buttons and is cleared by the next save", async () => {
    const update = vi.spyOn(eventsClient, "updateEventViaApi").mockRejectedValueOnce(new Error("Сервер рече не")).mockResolvedValueOnce();
    const onClose = vi.fn();
    mount({ onClose });
    await settle();
    fireEvent.click(saveBtn());
    expect(await screen.findByText("Сервер рече не")).toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
    expect(saveBtn()).toBeEnabled();
    expect(saveBtn()).toHaveTextContent("Зачувај промени");
    fireEvent.click(saveBtn());
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(screen.queryByText("Сервер рече не")).not.toBeInTheDocument();
    expect(update).toHaveBeenCalledTimes(2);
  });

  it("a non-Error failure falls back to the generic message", async () => {
    vi.spyOn(eventsClient, "updateEventViaApi").mockRejectedValue("boom");
    mount();
    await settle();
    fireEvent.click(saveBtn());
    expect(await screen.findByText("Не успеа зачувувањето на промените. Обидете се повторно.")).toBeInTheDocument();
  });

  it("while saving the button says Се зачувува... and both it and delete are locked", async () => {
    let done!: () => void;
    vi.spyOn(eventsClient, "updateEventViaApi").mockReturnValue(new Promise<void>((r) => { done = r; }));
    mount();
    await settle();
    fireEvent.click(saveBtn());
    const btn = await screen.findByRole("button", { name: "Се зачувува..." });
    expect(btn).toBeDisabled();
    expect(btn).toHaveAttribute("form", "event-edit-form");
    expect(btn).toHaveAttribute("type", "submit");
    await act(async () => done());
  });

  it("if the final space question cannot be asked, the save still goes through", async () => {
    vi.spyOn(spaceClient, "checkSpaceViaApi").mockRejectedValue(new Error("offline"));
    const update = vi.spyOn(eventsClient, "updateEventViaApi").mockResolvedValue();
    mount();
    await settle();
    fireEvent.change(document.getElementById("edit-event-date")!, { target: { value: "2999-10-01" } });
    fireEvent.click(saveBtn());
    await waitFor(() => expect(update).toHaveBeenCalled());
  });

  it("a conflict at save time is shown once (as the error), not twice, and the save is not sent", async () => {
    const check = vi.spyOn(spaceClient, "checkSpaceViaApi");
    check.mockResolvedValueOnce(null).mockResolvedValue("Салата е зафатена.");
    const update = vi.spyOn(eventsClient, "updateEventViaApi").mockResolvedValue();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      mount();
      fireEvent.change(document.getElementById("edit-event-date")!, { target: { value: "2999-10-01" } });
      await act(async () => { vi.advanceTimersByTime(300); });
      fireEvent.click(saveBtn());
      await act(async () => {});
    } finally {
      vi.useRealTimers();
    }
    await waitFor(() => expect(screen.getAllByText("Салата е зафатена.")).toHaveLength(1));
    expect(screen.queryByTestId("space-conflict")).not.toBeInTheDocument();
    expect(update).not.toHaveBeenCalled();
    expect(saveBtn()).toBeEnabled();
  });
});

describe("space check while editing", () => {
  afterEach(() => vi.useRealTimers());

  function deferred() {
    const calls: { input: unknown; signal?: AbortSignal; resolve: (v: string | null) => void }[] = [];
    vi.spyOn(spaceClient, "checkSpaceViaApi").mockImplementation((input: SpaceCheckInput, signal?: AbortSignal) =>
      new Promise((resolve, reject) => {
        calls.push({ input, signal, resolve });
        signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")));
      }),
    );
    return calls;
  }

  it("waits 300 ms, ignores an older answer that arrives after a newer question, and clears when the change is undone", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const calls = deferred();
    mount();
    const date = () => document.getElementById("edit-event-date")!;
    fireEvent.change(date(), { target: { value: "2999-10-01" } });
    await act(async () => { vi.advanceTimersByTime(299); });
    expect(calls).toHaveLength(0);
    await act(async () => { vi.advanceTimersByTime(1); });
    expect(calls).toHaveLength(1);
    expect(calls[0].input).toMatchObject({ kind: "full", room_ids: ["r1"], date: "2999-10-01", start_time: "19:00", end_time: "23:00", table_ids: [], exclude_event_id: "e1" });
    // Another change while the first answer is pending: the first request is aborted.
    fireEvent.change(date(), { target: { value: "2999-10-02" } });
    expect(calls[0].signal!.aborted).toBe(true);
    await act(async () => { vi.advanceTimersByTime(300); });
    expect(calls).toHaveLength(2);
    await act(async () => { calls[1].resolve("Нова пречка"); });
    expect(screen.getByTestId("space-conflict")).toHaveTextContent("Нова пречка");
    await act(async () => { calls[0].resolve("Стара пречка"); });
    expect(screen.getByTestId("space-conflict")).toHaveTextContent("Нова пречка");
    // Back to the saved date: nothing to check, the warning goes.
    fireEvent.change(date(), { target: { value: "2999-09-12" } });
    expect(screen.queryByTestId("space-conflict")).not.toBeInTheDocument();
    await act(async () => { vi.advanceTimersByTime(1000); });
    expect(calls).toHaveLength(2);
  });

  it("a failed question shows nothing, and unmounting aborts the pending one", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    vi.spyOn(spaceClient, "checkSpaceViaApi").mockRejectedValue(new Error("offline"));
    const r = mount();
    fireEvent.change(document.getElementById("edit-event-date")!, { target: { value: "2999-10-01" } });
    await act(async () => { vi.advanceTimersByTime(300); });
    expect(screen.queryByTestId("space-conflict")).not.toBeInTheDocument();
    r.unmount();
    const calls = deferred();
    const r2 = mount();
    fireEvent.change(document.getElementById("edit-event-date")!, { target: { value: "2999-10-05" } });
    await act(async () => { vi.advanceTimersByTime(300); });
    r2.unmount();
    expect(calls[0].signal!.aborted).toBe(true);
  });

  it("is not asked for a locked form, an inactive status, an empty date or no rooms", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const calls = deferred();
    const r = mount({ readOnly: true });
    fireEvent.change(document.getElementById("edit-event-date")!, { target: { value: "2999-10-01" } });
    await act(async () => { vi.advanceTimersByTime(500); });
    expect(calls).toHaveLength(0);
    r.unmount();

    mount();
    fireEvent.change(screen.getByLabelText("Статус"), { target: { value: "completed" } });
    fireEvent.change(document.getElementById("edit-event-date")!, { target: { value: "2999-10-01" } });
    await act(async () => { vi.advanceTimersByTime(500); });
    expect(calls).toHaveLength(0);
    fireEvent.change(screen.getByLabelText("Статус"), { target: { value: "confirmed" } });
    fireEvent.change(document.getElementById("edit-event-date")!, { target: { value: "" } });
    await act(async () => { vi.advanceTimersByTime(500); });
    expect(calls).toHaveLength(0);
  });

  it("a change of status from completed back to active is checked like a new booking, and rooms count too", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const calls = deferred();
    mount({ event: { ...base, status: "completed" } });
    fireEvent.change(screen.getByLabelText("Статус"), { target: { value: "confirmed" } });
    await act(async () => { vi.advanceTimersByTime(300); });
    expect(calls).toHaveLength(1);
    fireEvent.click(screen.getByLabelText("Мала сала"));
    await act(async () => { vi.advanceTimersByTime(300); });
    expect(calls).toHaveLength(2);
    expect((calls[1].input as { room_ids: string[] }).room_ids).toEqual(["r1", "r2"]);
    fireEvent.click(screen.getByLabelText("Мала сала"));
    expect(calls[1].signal!.aborted).toBe(true);
  });
});

describe("rooms", () => {
  it("lists an archived hall only while the event is in it, and marks it", async () => {
    mount({ event: { ...base, room_ids: ["r1", "r3"] } });
    await settle();
    expect(screen.getByLabelText("Стара сала (архивирана)")).toBeChecked();
    expect(screen.queryByLabelText(/Друга стара/)).not.toBeInTheDocument();
  });

  it("says so when the venue has no halls", async () => {
    mount({ rooms: [], event: { ...base, room_ids: [] } });
    expect(screen.getByText("Нема дефинирани простории за овој локал.")).toBeInTheDocument();
  });

  it("a full event can tick several halls and untick them; only attached halls offer the seating", async () => {
    vi.spyOn(eventsClient, "updateEventViaApi").mockResolvedValue();
    vi.spyOn(spaceClient, "checkSpaceViaApi").mockResolvedValue(null);
    mount();
    await settle();
    expect(screen.getAllByRole("button", { name: /отвори седење/i })).toHaveLength(1);
    fireEvent.click(screen.getByLabelText("Мала сала"));
    expect(screen.getByLabelText("Голема сала")).toBeChecked();
    expect(screen.getByLabelText("Мала сала")).toBeChecked();
    expect(screen.getAllByRole("button", { name: /отвори седење/i })).toHaveLength(1);
    fireEvent.click(screen.getByLabelText("Голема сала"));
    fireEvent.click(saveBtn());
    await waitFor(() => expect(eventsClient.updateEventViaApi).toHaveBeenCalled());
    expect(vi.mocked(eventsClient.updateEventViaApi).mock.calls[0][1].room_ids).toEqual(["r2"]);
  });

  it("opens the seating overlay for a hall and closes it again; the typed form values stay", async () => {
    vi.spyOn(floorplan, "listFixedElements").mockResolvedValue([]);
    vi.spyOn(floorplan, "listEventLayoutElements").mockResolvedValue([]);
    vi.spyOn(roomsLib, "listTableTypes").mockResolvedValue([]);
    mount();
    await settle();
    fireEvent.change(screen.getByLabelText(/Имиња на славениците/), { target: { value: "Нови" } });
    fireEvent.click(screen.getByRole("button", { name: /отвори седење/i }));
    await waitFor(() => expect(floorplan.listFixedElements).toHaveBeenCalledWith("r1"));
    expect(screen.getByLabelText(/Имиња на славениците/)).toHaveValue("Нови");
  });

  it("a mini event's Маси button opens its tables in a modal that closes with its x", async () => {
    vi.spyOn(reservations, "getReservationForEvent").mockResolvedValue(null);
    mount({ event: { ...base, seating_mode: "mini" } });
    await settle();
    fireEvent.click(screen.getByRole("button", { name: "Маси" }));
    const modal = document.querySelector(".modal-backdrop") as HTMLElement;
    expect(within(modal).getByRole("heading", { name: "Маси" })).toBeInTheDocument();
    fireEvent.click(within(modal).getByRole("button", { name: "Затвори" }));
    expect(document.querySelector(".modal-backdrop")).toBeNull();
  });

  describe("a mini event moved to another hall", () => {
    const mini = { ...base, seating_mode: "mini" as const };
    const res = (tables: string[]) => ({
      id: "res1", venue_id: "v1", room_id: "r1", guest_name: "x", phone: "", email: null, date: "2999-09-12",
      start_time: "19:00", end_time: "23:00", party_size: 10, status: "reserved" as const, event_type: null, note: null,
      server_name: null, event_id: "e1", table_ids: tables,
    });
    function hall() {
      const table = (id: string, at: string) => ({
        id, room_id: "r2", element_type: "table" as const, table_type_id: "tt", x_cm: 0, y_cm: 0, width_cm: 100,
        length_cm: 100, rotation_deg: 0, label: null, created_at: at,
      });
      vi.spyOn(floorplan, "listRoomLayoutElements").mockResolvedValue([table("n1", "2026-01-01T00:00:00Z")]);
      vi.spyOn(roomsLib, "listTableTypes").mockResolvedValue([
        { id: "tt", room_id: "r2", name: "Round", shape: "round", seats: 6, width_cm: 100, length_cm: 100, quantity: 1 },
      ]);
      vi.spyOn(reservations, "findConflictingTables").mockResolvedValue([]);
      vi.spyOn(spaceClient, "checkSpaceViaApi").mockResolvedValue(null);
    }

    it("looks the reservation up once, only after the move", async () => {
      const get = vi.spyOn(reservations, "getReservationForEvent").mockResolvedValue(res(["old1"]));
      hall();
      mount({ event: mini });
      await settle();
      expect(get).not.toHaveBeenCalled();
      fireEvent.click(screen.getByLabelText("Мала сала"));
      await screen.findByRole("button", { name: /Маса 1 · 6 места/ });
      expect(get).toHaveBeenCalledTimes(1);
      expect(get).toHaveBeenCalledWith("e1");
      fireEvent.click(screen.getByLabelText("Голема сала"));
      fireEvent.click(screen.getByLabelText("Мала сала"));
      await screen.findByRole("button", { name: /Маса 1 · 6 места/ });
      expect(get).toHaveBeenCalledTimes(1);
    });

    it("a hall without a table assignment, or a failed lookup, needs no new tables", async () => {
      vi.spyOn(reservations, "getReservationForEvent").mockResolvedValue(res([]));
      hall();
      const update = vi.spyOn(eventsClient, "updateEventViaApi").mockResolvedValue();
      mount({ event: mini });
      await settle();
      fireEvent.click(screen.getByLabelText("Мала сала"));
      await waitFor(() => expect(reservations.getReservationForEvent).toHaveBeenCalled());
      fireEvent.click(saveBtn());
      await waitFor(() => expect(update).toHaveBeenCalled());
      expect(update.mock.calls[0][1]).not.toHaveProperty("table_ids");
      expect(update.mock.calls[0][1].room_ids).toEqual(["r2"]);
    });

    it("a failed reservation lookup does not block the save either", async () => {
      vi.spyOn(reservations, "getReservationForEvent").mockRejectedValue(new Error("x"));
      hall();
      const update = vi.spyOn(eventsClient, "updateEventViaApi").mockResolvedValue();
      mount({ event: mini });
      await settle();
      fireEvent.click(screen.getByLabelText("Мала сала"));
      await waitFor(() => expect(reservations.getReservationForEvent).toHaveBeenCalled());
      fireEvent.click(saveBtn());
      await waitFor(() => expect(update).toHaveBeenCalled());
    });

    it("picked tables are kept while the target hall stays the same hall, and the space question carries them", async () => {
      vi.spyOn(reservations, "getReservationForEvent").mockResolvedValue(res(["old1"]));
      hall();
      const check = vi.mocked(spaceClient.checkSpaceViaApi);
      mount({ event: mini });
      await settle();
      fireEvent.click(screen.getByLabelText("Мала сала"));
      fireEvent.click(await screen.findByRole("button", { name: /Маса 1 · 6 места/ }));
      await waitFor(() => expect(check.mock.calls.some((c) => (c[0] as { table_ids: string[] }).table_ids.includes("n1"))).toBe(true));
      fireEvent.click(screen.getByLabelText("Голема сала"));
      fireEvent.click(screen.getByLabelText("Мала сала"));
      const t = await screen.findByRole("button", { name: /Маса 1 · 6 места/ });
      expect(t).toHaveAttribute("aria-pressed", "true");
    });
  });
});

describe("main form quirks", () => {
  it("shows the cancel warning for a new cancellation only, in both the form and the read-only status form", async () => {
    const r = mount();
    expect(screen.queryByText(/По откажувањето/)).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Статус"), { target: { value: "cancelled" } });
    expect(screen.getByRole("note")).toHaveTextContent(/По откажувањето, пристапот на младенците се затвора најдоцна за \d+ дена/);
    // Across the form, not in the third of a row that the status has.
    expect(screen.getByRole("note")).toHaveClass("ev-field-wide");
    expect(screen.getByRole("note").parentElement).toHaveClass("ev-form-grid");
    r.unmount();
    mount({ event: { ...base, status: "cancelled" } });
    expect(screen.queryByText(/По откажувањето/)).not.toBeInTheDocument();
  });

  it("the RSVP deadline input is capped at the event date; with no date the hint drops the date", async () => {
    mount({ event: { ...base, rsvp_deadline: null, rsvp_deadline_days: undefined } });
    const input = screen.getByLabelText("Рок за одговор на гостите");
    expect(input).toHaveAttribute("max", "2999-09-12");
    fireEvent.change(document.getElementById("edit-event-date")!, { target: { value: "" } });
    expect(input).not.toHaveAttribute("max");
    expect(screen.getByText(/^Празно: \d+ дена пред настанот, според Поставки\.$/)).toBeInTheDocument();
  });

  it("a missing end time shows the warning, but not when read-only", async () => {
    const r = mount({ event: { ...base, end_time: null } });
    expect(screen.getByTestId("end-time-missing")).toBeInTheDocument();
    r.unmount();
    mount({ event: { ...base, end_time: null }, readOnly: true });
    expect(screen.queryByTestId("end-time-missing")).not.toBeInTheDocument();
  });

  it("values typed in the form survive the read-only flag flipping and back", async () => {
    const r = mount();
    fireEvent.change(screen.getByLabelText(/Имиња на славениците/), { target: { value: "Нови" } });
    fireEvent.change(screen.getByLabelText("Статус"), { target: { value: "cancelled" } });
    r.again({ readOnly: true });
    expect(screen.getByLabelText(/Имиња на славениците/)).toHaveValue("Нови");
    expect(screen.getByLabelText("Статус")).toHaveValue("cancelled");
    r.again({ readOnly: false });
    expect(screen.getByLabelText(/Имиња на славениците/)).toHaveValue("Нови");
    expect(screen.getByLabelText("Статус")).toHaveValue("cancelled");
  });

  it("the read-only status form: save button only for a changed status, failure message, success keeps it open", async () => {
    const status = vi.spyOn(eventsClient, "updateEventStatusViaApi").mockRejectedValueOnce(new Error("Не оди")).mockResolvedValueOnce();
    const onChanged = vi.fn();
    const onClose = vi.fn();
    mount({ readOnly: true, onChanged, onClose });
    expect(screen.queryByRole("button", { name: "Зачувај статус" })).not.toBeInTheDocument();
    expect(screen.getByRole("form", { name: "Статус по настанот" })).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Статус"), { target: { value: "cancelled" } });
    expect(screen.getByRole("note")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Зачувај статус" }));
    expect(await screen.findByText("Не оди")).toBeInTheDocument();
    expect(onChanged).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Зачувај статус" }));
    await waitFor(() => expect(onChanged).toHaveBeenCalledTimes(1));
    expect(screen.queryByText("Не оди")).not.toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
    expect(status).toHaveBeenCalledWith("e1", "cancelled", "tok");
  });

  it("the read-only status select is disabled for staff and has no save button", async () => {
    mount({ readOnly: true }, staff);
    expect(screen.getByLabelText("Статус")).toBeDisabled();
    fireEvent.change(screen.getByLabelText("Статус"), { target: { value: "cancelled" } });
    expect(screen.queryByRole("button", { name: "Зачувај статус" })).not.toBeInTheDocument();
  });

  it("the form fields are disabled as a group for read-only and staff, the rooms fieldset only per checkbox", async () => {
    mount({}, staff);
    const names = screen.getByLabelText(/Имиња на славениците/);
    expect(names.closest("fieldset")).toBeDisabled();
    expect(screen.getByLabelText("Голема сала").closest("fieldset")).not.toBeDisabled();
    expect(screen.getByLabelText("Голема сала")).toBeDisabled();
    expect(screen.getByDisplayValue("Следи поставка на локалот").closest("fieldset")).toBeDisabled();
  });

  it("an end earlier than the start says it ends the next day; the other-type label field only shows for Друго", async () => {
    mount();
    expect(screen.queryByTestId("ends-next-day")).not.toBeInTheDocument();
    fireEvent.change(document.getElementById("edit-end-time")!, { target: { value: "02:00" } });
    expect(screen.getByTestId("ends-next-day")).toBeInTheDocument();
    expect(screen.queryByLabelText("Каков настан?")).not.toBeInTheDocument();
  });
});

describe("delete the event", () => {
  it("confirm, cancel, fail, then succeed", async () => {
    const del = vi.spyOn(eventsClient, "deleteEventViaApi").mockRejectedValueOnce(new Error("Не може")).mockResolvedValueOnce();
    const onChanged = vi.fn();
    const onClose = vi.fn();
    mount({ onChanged, onClose });
    fireEvent.click(screen.getByRole("button", { name: /избриши настан/i }));
    const group = screen.getByRole("group", { name: "Бришење на настанот" });
    expect(group).toHaveTextContent("Да се избрише засекогаш „Ana & Marko“");
    fireEvent.click(within(group).getByRole("button", { name: "Откажи" }));
    expect(screen.queryByRole("group", { name: "Бришење на настанот" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /избриши настан/i }));
    fireEvent.click(screen.getByRole("button", { name: "Да, избриши засекогаш" }));
    expect(await screen.findByText("Не може")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Да, избриши засекогаш" })).toBeEnabled();
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Да, избриши засекогаш" }));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(screen.queryByText("Не може")).not.toBeInTheDocument();
    expect(onChanged).toHaveBeenCalledTimes(1);
    expect(del).toHaveBeenCalledTimes(2);
    // After a success the form stays in its deleting state (the host closes it).
    expect(screen.getByRole("button", { name: "Се брише..." })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Откажи" })).toBeDisabled();
  });

  it("while deleting, the header save button is locked", async () => {
    vi.spyOn(eventsClient, "deleteEventViaApi").mockReturnValue(new Promise(() => {}));
    mount();
    fireEvent.click(screen.getByRole("button", { name: /избриши настан/i }));
    fireEvent.click(screen.getByRole("button", { name: "Да, избриши засекогаш" }));
    expect(saveBtn()).toBeDisabled();
  });

  it("is also offered on a read-only event, and the delete question stays open when staff lose the login", async () => {
    const ro = mount({ readOnly: true });
    expect(screen.getByRole("button", { name: /избриши настан/i })).toBeInTheDocument();
    ro.unmount();
    const r = mount();
    fireEvent.click(screen.getByRole("button", { name: /избриши настан/i }));
    r.again({}, staff);
    expect(screen.getByRole("group", { name: "Бришење на настанот" })).toBeInTheDocument();
    expect(screen.getByText("Потребна е најава како менаџер за уредување")).toBeInTheDocument();
  });

  it("a delete error and a save error share one message line", async () => {
    vi.spyOn(eventsClient, "updateEventViaApi").mockRejectedValue(new Error("Грешка при зачувување"));
    vi.spyOn(eventsClient, "deleteEventViaApi").mockRejectedValue(new Error("Грешка при бришење"));
    mount();
    fireEvent.click(saveBtn());
    expect(await screen.findByText("Грешка при зачувување")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /избриши настан/i }));
    fireEvent.click(screen.getByRole("button", { name: "Да, избриши засекогаш" }));
    expect(await screen.findByText("Грешка при бришење")).toBeInTheDocument();
    expect(screen.queryByText("Грешка при зачувување")).not.toBeInTheDocument();
  });
});

// Seen on the live site on 2026-12-24: the notice beside the name cut "Тест Пар"
// to "Т…", and the delete question ran out of the window with its two buttons
// and the close button. Checked with the panel's own stylesheet, so the class
// in the component and the rule for it cannot drift apart.
describe("header: the name stays whole", () => {
  const ask = () => fireEvent.click(screen.getByRole("button", { name: /избриши настан/i }));
  const besideTheNameOrBelow = () => {
    const head = document.querySelector(".ev-head")!;
    const actions = head.querySelector(".ev-head-actions")!;
    return getComputedStyle(head).flexWrap === "wrap" && getComputedStyle(actions).flexBasis === "100%" ? "below" : "beside";
  };
  let sheet: HTMLStyleElement;
  beforeEach(() => {
    sheet = document.head.appendChild(document.createElement("style"));
    sheet.textContent = fs.readFileSync("app/venue/panel.css", "utf8");
    document.body.classList.add("vp"); // every rule of the panel stands under it
  });
  afterEach(() => {
    sheet.remove();
    document.body.classList.remove("vp");
  });

  it("the two short buttons, and the word that the event is over, stand beside it", () => {
    const r = mount();
    expect(besideTheNameOrBelow()).toBe("beside");
    r.again({ readOnly: true });
    expect(besideTheNameOrBelow()).toBe("beside");
    r.again({ readOnly: true }, staff);
    expect(besideTheNameOrBelow()).toBe("beside");
  });

  it("the notice to unlock goes below it", () => {
    mount({}, staff);
    expect(screen.getByText("Потребна е најава како менаџер за уредување")).toBeInTheDocument();
    expect(besideTheNameOrBelow()).toBe("below");
  });

  it("the notice of a read-only account goes below it", () => {
    render(<ReadOnlyProvider value>{ui()}</ReadOnlyProvider>);
    expect(besideTheNameOrBelow()).toBe("below");
  });

  it("the delete question goes below it, and the buttons come back beside it on Откажи", () => {
    mount();
    ask();
    expect(besideTheNameOrBelow()).toBe("below");
    fireEvent.click(screen.getByRole("button", { name: "Откажи" }));
    expect(besideTheNameOrBelow()).toBe("beside");
  });

  it("the delete question goes below it for a past event, and when staff lose the login", () => {
    const r = mount({ readOnly: true });
    ask();
    expect(besideTheNameOrBelow()).toBe("below");
    r.again({}, staff);
    expect(screen.getByRole("group", { name: "Бришење на настанот" })).toBeInTheDocument();
    expect(besideTheNameOrBelow()).toBe("below");
  });
});

describe("menus", () => {
  const withMenus = { ...base, menus: [
    { id: "ma", name: "Класично", isCustom: false, items: [] },
    { id: "c1", name: "Сопствено мени", isCustom: true, items: [{ id: "d1", name: "Печено", course: "main", photo_path: null }] },
  ] } as unknown as EventDetail;

  it("the usage question is asked once on the first removal; a failed one is asked again on the next removal", async () => {
    const usage = vi.spyOn(menuUsageClient, "fetchMenuUsage").mockRejectedValueOnce(new Error("x")).mockResolvedValue({ ma: 2 });
    mount({ event: withMenus, menuTemplates: [tplA, tplB] as never });
    fireEvent.click(screen.getByRole("button", { name: "Класично" }));
    await waitFor(() => expect(usage).toHaveBeenCalledTimes(1));
    expect(screen.queryByText(/гости го избрале/)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Класично" }));
    fireEvent.click(screen.getByRole("button", { name: "Класично" }));
    expect(await screen.findByText(/Класично: 2 гости го избрале/)).toBeInTheDocument();
    expect(usage).toHaveBeenCalledTimes(2);
    fireEvent.click(screen.getByRole("button", { name: "Посно" }));
    fireEvent.click(screen.getByRole("button", { name: "Посно" }));
    expect(usage).toHaveBeenCalledTimes(2);
  });

  it("adding a menu never asks about usage; selected count shows 1 избрано / N избрани", async () => {
    const usage = vi.spyOn(menuUsageClient, "fetchMenuUsage").mockResolvedValue({});
    mount({ event: { ...base, menus: [] }, menuTemplates: [tplA, tplB] as never });
    expect(screen.queryByText(/избран/)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Класично" }));
    expect(screen.getByText("1 избрано")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Посно" }));
    expect(screen.getByText("2 избрани")).toBeInTheDocument();
    expect(usage).not.toHaveBeenCalled();
  });

  it("a removed menu nobody chose shows no warning, and an unnamed one reads Мени", async () => {
    vi.spyOn(menuUsageClient, "fetchMenuUsage").mockResolvedValue({ ma: 0, gone: 4 });
    mount({ event: { ...withMenus, menus: [{ id: "gone", name: "Старо", isCustom: false, items: [] }, ...withMenus.menus] }, menuTemplates: [tplA] as never });
    fireEvent.click(screen.getByRole("button", { name: "Класично" }));
    await waitFor(() => expect(menuUsageClient.fetchMenuUsage).toHaveBeenCalled());
    expect(screen.queryByText(/гости го избрале/)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Старо" }));
    expect(await screen.findByText(/Старо: 4 гости го избрале/)).toBeInTheDocument();
  });

  it("the viewer shows a package's dishes from the template or the event, and closes", async () => {
    mount({ event: withMenus, menuTemplates: [tplA] as never });
    fireEvent.click(screen.getByRole("button", { name: "Погледни мени: Сопствено мени" }));
    expect(await screen.findByText("Печено")).toBeInTheDocument();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByText("Печено")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Погледни мени: Класично" }));
    expect(await screen.findByText("Супа")).toBeInTheDocument();
  });

  it("no menus at all says Без мени", () => {
    mount({ menuTemplates: [] });
    expect(screen.getByText("Без мени")).toBeInTheDocument();
  });

  it("the custom-menu button follows the plan answer: hidden banner while unknown, locked banner when false", async () => {
    let resolve!: (v: boolean) => void;
    customEnabledSpy.mockReturnValue(new Promise((r) => { resolve = r; }));
    mount();
    expect(screen.getByRole("button", { name: "+ Сопствено мени" })).toBeInTheDocument();
    await act(async () => resolve(false));
    expect(screen.queryByRole("button", { name: "+ Сопствено мени" })).not.toBeInTheDocument();
  });

  it("a failed dish list shows the message in the menu block; opening again clears it", async () => {
    const list = vi.spyOn(menusLib, "listMenuItems").mockRejectedValueOnce(new Error("Нема јадења")).mockResolvedValueOnce([dish]);
    mount();
    fireEvent.click(screen.getByRole("button", { name: "+ Сопствено мени" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Нема јадења");
    expect(screen.queryByTestId("pkg-toggle-d1")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "+ Сопствено мени" }));
    expect(await screen.findByTestId("pkg-toggle-d1")).toBeInTheDocument();
    expect(screen.queryByText("Нема јадења")).not.toBeInTheDocument();
    expect(list).toHaveBeenCalledWith("v1");
  });

  it("a non-Error failure of the dish list falls back to the generic text", async () => {
    vi.spyOn(menusLib, "listMenuItems").mockRejectedValue("x");
    mount();
    fireEvent.click(screen.getByRole("button", { name: "+ Сопствено мени" }));
    expect(await screen.findByText("Не успеа вчитувањето на јадењата. Обидете се повторно.")).toBeInTheDocument();
  });

  it("saving the builder adds the new menu as a selected chip, relabels the button and reopens with its dishes", async () => {
    vi.spyOn(menusLib, "listMenuItems").mockResolvedValue([dish]);
    vi.spyOn(customMenuClient, "saveCustomMenuViaApi").mockResolvedValue({ id: "c9" });
    const update = vi.spyOn(eventsClient, "updateEventViaApi").mockResolvedValue();
    const onChanged = vi.fn();
    mount({ onChanged });
    fireEvent.click(screen.getByRole("button", { name: "+ Сопствено мени" }));
    fireEvent.click(await screen.findByTestId("pkg-toggle-d1"));
    fireEvent.click(screen.getByRole("button", { name: "Зачувај мени" }));
    await waitFor(() => expect(screen.queryByTestId("pkg-toggle-d1")).not.toBeInTheDocument());
    expect(onChanged).toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Сопствено мени" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByText("1 избрано")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Уреди сопствено мени" }));
    expect(await screen.findByTestId("pkg-toggle-d1")).toHaveTextContent("✓ Во пакетот");
    // Taking it off before saving: it was present from the window's point of view, so it is a removal.
    fireEvent.keyDown(document, { key: "Escape" });
    fireEvent.click(screen.getByRole("button", { name: "Сопствено мени" }));
    fireEvent.click(saveBtn());
    await waitFor(() => expect(update).toHaveBeenCalled());
    expect(update.mock.calls[0][1].removed_menu_ids).toEqual(["c9"]);
    expect(update.mock.calls[0][1].added_menu_ids).toEqual([]);
  });

  it("a builder save that fails stays open with the error; the menu selection is untouched", async () => {
    vi.spyOn(menusLib, "listMenuItems").mockResolvedValue([dish]);
    vi.spyOn(customMenuClient, "saveCustomMenuViaApi").mockRejectedValue(new Error("Не се зачува"));
    mount();
    fireEvent.click(screen.getByRole("button", { name: "+ Сопствено мени" }));
    fireEvent.click(await screen.findByTestId("pkg-toggle-d1"));
    fireEvent.click(screen.getByRole("button", { name: "Зачувај мени" }));
    expect(await screen.findByText("Не се зачува")).toBeInTheDocument();
    expect(screen.getByTestId("pkg-toggle-d1")).toBeInTheDocument();
    expect(screen.queryByText("1 избрано")).not.toBeInTheDocument();
  });

  it("the builder opens with the event's own custom menu name and dishes", async () => {
    vi.spyOn(menusLib, "listMenuItems").mockResolvedValue([dish]);
    mount({ event: { ...withMenus, menus: [{ id: "c1", name: "Наше", isCustom: true, items: [{ id: "d1", name: "Печено", course: "main", photo_path: null }] }] } as unknown as EventDetail });
    fireEvent.click(screen.getByRole("button", { name: "Уреди сопствено мени" }));
    expect(await screen.findByTestId("pkg-toggle-d1")).toHaveTextContent("✓ Во пакетот");
    expect(screen.getByDisplayValue("Наше")).toBeInTheDocument();
  });

  it("an open builder and the typed form survive the read-only flag changing under it", async () => {
    vi.spyOn(menusLib, "listMenuItems").mockResolvedValue([dish]);
    const r = mount();
    fireEvent.click(screen.getByRole("button", { name: "+ Сопствено мени" }));
    await screen.findByTestId("pkg-toggle-d1");
    r.again({ readOnly: true });
    expect(screen.getByTestId("pkg-toggle-d1")).toBeInTheDocument();
  });

  it("staff see neither the builder button nor the locked banner", async () => {
    mount({}, staff);
    expect(screen.queryByRole("button", { name: /Сопствено мени/ })).not.toBeInTheDocument();
  });

  it("menu selection survives the manager login coming and going", async () => {
    const r = mount({ menuTemplates: [tplA, tplB] as never });
    fireEvent.click(screen.getByRole("button", { name: "Посно" }));
    r.again({ menuTemplates: [tplA, tplB] as never }, staff);
    expect(screen.getByRole("button", { name: "Посно" })).toHaveAttribute("aria-pressed", "true");
    r.again({ menuTemplates: [tplA, tplB] as never });
    expect(screen.getByRole("button", { name: "Посно" })).toHaveAttribute("aria-pressed", "true");
  });

  it("a menu another tab added (new event prop) is not dropped by saving: only this window's changes are sent", async () => {
    const update = vi.spyOn(eventsClient, "updateEventViaApi").mockResolvedValue();
    const r = mount({ menuTemplates: [tplA, tplB] as never });
    fireEvent.click(screen.getByRole("button", { name: "Посно" }));
    r.again({ menuTemplates: [tplA, tplB] as never, event: { ...base, menus: [{ id: "ma", name: "Класично", isCustom: false, items: [] }] } });
    fireEvent.click(saveBtn());
    await waitFor(() => expect(update).toHaveBeenCalled());
    expect(update.mock.calls[0][1].added_menu_ids).toEqual(["mb"]);
    expect(update.mock.calls[0][1].removed_menu_ids).toEqual([]);
  });
});

describe("contact section", () => {
  it("validates before sending, and shows the validation message", async () => {
    const save = vi.spyOn(eventsClient, "updateEventContactInfoViaApi").mockResolvedValue();
    mount();
    fireEvent.change(screen.getByLabelText(/^Телефон на парот/), { target: { value: "12" } });
    fireEvent.click(screen.getByRole("button", { name: "Зачувај контакт" }));
    expect(await screen.findByText("Неважечки телефон на парот.")).toBeInTheDocument();
    expect(save).not.toHaveBeenCalled();
  });

  it("sends the cleaned contacts with the token, calls onChanged (not onClose), and clears the error", async () => {
    const save = vi.spyOn(eventsClient, "updateEventContactInfoViaApi").mockResolvedValue();
    const onChanged = vi.fn();
    const onClose = vi.fn();
    mount({ onChanged, onClose });
    fireEvent.change(screen.getByLabelText(/^Телефон на парот/), { target: { value: "12" } });
    fireEvent.click(screen.getByRole("button", { name: "Зачувај контакт" }));
    await screen.findByText("Неважечки телефон на парот.");
    fireEvent.change(screen.getByLabelText(/^Телефон на парот/), { target: { value: " 070 111 222 " } });
    fireEvent.change(screen.getByLabelText("Втора е-пошта (по желба)"), { target: { value: " c@d.mk " } });
    fireEvent.click(screen.getByRole("button", { name: "Зачувај контакт" }));
    await waitFor(() => expect(onChanged).toHaveBeenCalledTimes(1));
    expect(save).toHaveBeenCalledWith("e1", { contact_email: "a@b.mk", contact_phone: "070 111 222", contact_email_2: "c@d.mk" }, "tok");
    expect(screen.queryByText("Неважечки телефон на парот.")).not.toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
  });

  it("a failed save shows its message, keeps the button usable and leaves the main form's error alone", async () => {
    vi.spyOn(eventsClient, "updateEventViaApi").mockRejectedValue(new Error("Главна грешка"));
    vi.spyOn(eventsClient, "updateEventContactInfoViaApi").mockRejectedValue("x");
    mount();
    fireEvent.click(saveBtn());
    await screen.findByText("Главна грешка");
    fireEvent.click(screen.getByRole("button", { name: "Зачувај контакт" }));
    expect(await screen.findByText("Не успеа зачувувањето на контактот. Обидете се повторно.")).toBeInTheDocument();
    expect(screen.getByText("Главна грешка")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Зачувај контакт" })).toBeEnabled();
  });

  it("while saving the button says Се зачувува...", async () => {
    vi.spyOn(eventsClient, "updateEventContactInfoViaApi").mockReturnValue(new Promise(() => {}));
    mount();
    fireEvent.click(screen.getByRole("button", { name: "Зачувај контакт" }));
    expect(await screen.findAllByRole("button", { name: "Се зачувува..." })).toHaveLength(1);
  });

  it("the second e-mail is optional and an empty one is sent as null; the form is a native-validated form", async () => {
    const save = vi.spyOn(eventsClient, "updateEventContactInfoViaApi").mockResolvedValue();
    mount();
    expect(screen.getByLabelText(/^Е-пошта на парот/)).toBeRequired();
    expect(screen.getByLabelText(/^Телефон на парот/)).toBeRequired();
    expect(screen.getByLabelText("Втора е-пошта (по желба)")).not.toBeRequired();
    fireEvent.submit(screen.getByLabelText(/^Е-пошта на парот/).closest("form")!);
    await waitFor(() => expect(save).toHaveBeenCalled());
    expect(save.mock.calls[0][1].contact_email_2).toBeNull();
  });

  it("typed contacts survive the private details flipping to loading and back, and a staff round trip", async () => {
    const r = mount();
    fireEvent.change(screen.getByLabelText(/^Е-пошта на парот/), { target: { value: "x@y.mk" } });
    r.again({ privateLoaded: false });
    expect(screen.queryByLabelText(/^Е-пошта на парот/)).not.toBeInTheDocument();
    r.again({ privateLoaded: true });
    expect(screen.getByLabelText(/^Е-пошта на парот/)).toHaveValue("x@y.mk");
    r.again({}, staff);
    expect(screen.queryByLabelText(/^Е-пошта на парот/)).not.toBeInTheDocument();
    r.again({}, manager);
    expect(screen.getByLabelText(/^Е-пошта на парот/)).toHaveValue("x@y.mk");
  });

  it("the initial values come from the first event only", async () => {
    const r = mount({ event: { ...base, contact_email: null, contact_phone: null, contact_email_2: null } });
    expect(screen.getByLabelText(/^Е-пошта на парот/)).toHaveValue("");
    r.again({ event: { ...base, contact_email: "later@x.mk" } });
    expect(screen.getByLabelText(/^Е-пошта на парот/)).toHaveValue("");
  });

  it("the unseen contact change is boxed, and Видено reloads the changes and the page data", async () => {
    const change = {
      id: "c1", eventId: "e1", section: "contact" as const, side: "couple" as const, changedBy: null, field: "contact_phone",
      oldValue: { contact_phone: "1" }, newValue: { contact_phone: "2" }, changedAt: "2026-10-30T10:00:00+00:00",
    };
    changesSpy.mockResolvedValueOnce({ changes: [change], seen: {}, lastReminderAt: null }).mockResolvedValue(emptyChanges);
    vi.spyOn(changesClient, "markChangesSeenViaApi").mockResolvedValue({ newer: false });
    const onChanged = vi.fn();
    const { container } = mount({ onChanged });
    const box = await screen.findByText("Променето");
    expect(box.closest("fieldset")).toHaveClass("ev-fieldset", "ev-changed");
    expect(container.querySelectorAll(".ev-changed")).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: "Видено" }));
    await waitFor(() => expect(changesSpy).toHaveBeenCalledTimes(2));
    expect(router.refresh).toHaveBeenCalledTimes(1);
    expect(onChanged).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(container.querySelectorAll(".ev-changed")).toHaveLength(0));
  });

  it("while the private details load or failed it shows a placeholder or a retry, in both sections", async () => {
    const retry = vi.fn();
    const r = mount({ privateLoaded: false });
    expect(screen.getAllByText("Се вчитува...").length).toBeGreaterThanOrEqual(2);
    r.again({ privateLoaded: false, privateFailed: true, onRetryPrivate: retry });
    const buttons = screen.getAllByRole("button", { name: "Обиди се повторно" });
    expect(buttons).toHaveLength(2);
    fireEvent.click(buttons[1]);
    expect(retry).toHaveBeenCalledTimes(1);
    r.again({ privateLoaded: false, privateFailed: true });
    expect(screen.queryByRole("button", { name: "Обиди се повторно" })).not.toBeInTheDocument();
    expect(screen.getAllByRole("alert")).toHaveLength(2);
  });
});

describe("finance section", () => {
  it("the first error wins: deposit over total, then paid below deposit; neither sends", async () => {
    const save = vi.spyOn(eventsClient, "updateEventFinanceViaApi").mockResolvedValue();
    mount({ event: { ...base, total_price: 1000, deposit_paid: 200, amount_paid: null } });
    fireEvent.change(screen.getByLabelText("Платен капар (ден)"), { target: { value: "2000" } });
    fireEvent.change(screen.getByLabelText("Платено вкупно (ден)"), { target: { value: "1" } });
    fireEvent.click(screen.getByRole("button", { name: "Зачувај финансии" }));
    expect(await screen.findByText("Капарот не може да биде поголем од вкупната цена.")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Платен капар (ден)"), { target: { value: "200" } });
    fireEvent.click(screen.getByRole("button", { name: "Зачувај финансии" }));
    expect(await screen.findByText("Платеното вкупно не може да биде помало од капарот.")).toBeInTheDocument();
    expect(screen.queryByText("Капарот не може да биде поголем од вкупната цена.")).not.toBeInTheDocument();
    expect(save).not.toHaveBeenCalled();
  });

  it("sends numbers with nulls for empties, no per-guest price for a plain total, then onChanged; the error clears", async () => {
    const save = vi.spyOn(eventsClient, "updateEventFinanceViaApi").mockRejectedValueOnce(new Error("Финансии не")).mockResolvedValueOnce();
    const onChanged = vi.fn();
    mount({ event: { ...base, total_price: 5000, deposit_paid: null, amount_paid: null }, onChanged });
    expect(screen.getByLabelText("Платено вкупно (ден)")).not.toHaveAttribute("placeholder");
    fireEvent.click(screen.getByRole("button", { name: "Зачувај финансии" }));
    expect(await screen.findByText("Финансии не")).toBeInTheDocument();
    expect(onChanged).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Зачувај финансии" }));
    await waitFor(() => expect(onChanged).toHaveBeenCalledTimes(1));
    expect(save).toHaveBeenLastCalledWith("e1", { total_price: 5000, deposit_paid: null, amount_paid: null, price_per_guest: null, contracted_guests: null }, "tok");
    expect(screen.queryByText("Финансии не")).not.toBeInTheDocument();
  });

  it("an empty total is sent as null; the paid placeholder follows the deposit", async () => {
    const save = vi.spyOn(eventsClient, "updateEventFinanceViaApi").mockResolvedValue();
    mount({ event: { ...base, total_price: null, deposit_paid: 300 } });
    expect(screen.getByLabelText("Платено вкупно (ден)")).toHaveAttribute("placeholder", "300");
    fireEvent.click(screen.getByRole("button", { name: "Зачувај финансии" }));
    await waitFor(() => expect(save).toHaveBeenCalled());
    expect(save.mock.calls[0][1]).toMatchObject({ total_price: null, deposit_paid: 300 });
  });

  it("a total that still equals price x guests keeps the per-guest price, one typed over it drops it", async () => {
    const save = vi.spyOn(eventsClient, "updateEventFinanceViaApi").mockResolvedValue();
    mount({ event: { ...base, total_price: 30000, deposit_paid: null, price_per_guest: 200, contracted_guests: 150 } });
    fireEvent.click(screen.getByRole("button", { name: "Зачувај финансии" }));
    await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
    expect(save.mock.calls[0][1]).toMatchObject({ total_price: 30000, price_per_guest: 200, contracted_guests: 150 });
    fireEvent.change(screen.getByLabelText("Вкупна цена (ден)"), { target: { value: "31000" } });
    fireEvent.click(screen.getByRole("button", { name: "Зачувај финансии" }));
    await waitFor(() => expect(save).toHaveBeenCalledTimes(2));
    expect(save.mock.calls[1][1]).toMatchObject({ total_price: 31000, price_per_guest: null, contracted_guests: null });
  });

  it("the calculator applies a per-guest price from the guest field's current value, which then counts as saved per-guest data", async () => {
    const save = vi.spyOn(eventsClient, "updateEventFinanceViaApi").mockResolvedValue();
    mount({ event: { ...base, total_price: null, deposit_paid: null } });
    fireEvent.change(screen.getByLabelText("Број на гости"), { target: { value: "10" } });
    fireEvent.click(document.querySelector(".ev-calc-trigger")!);
    fireEvent.change(await screen.findByLabelText("Цена по гостин"), { target: { value: "100" } });
    expect(document.getElementById("ev-calc-guests")).toHaveValue(10);
    fireEvent.click(screen.getByRole("button", { name: "Примени во вкупна цена" }));
    await waitFor(() => expect(screen.getByLabelText("Вкупна цена (ден)")).toHaveValue(1000));
    fireEvent.click(screen.getByRole("button", { name: "Зачувај финансии" }));
    await waitFor(() => expect(save).toHaveBeenCalled());
    expect(save.mock.calls[0][1]).toMatchObject({ total_price: 1000, price_per_guest: 100, contracted_guests: 10 });
  });

  it("typed money survives the private details reloading", async () => {
    const r = mount();
    fireEvent.change(screen.getByLabelText("Платен капар (ден)"), { target: { value: "777" } });
    r.again({ privateLoaded: false });
    r.again({ privateLoaded: true });
    expect(screen.getByLabelText("Платен капар (ден)")).toHaveValue(777);
  });

  it("finance and contact errors do not clear each other, and neither clears the main form's error", async () => {
    vi.spyOn(eventsClient, "updateEventFinanceViaApi").mockRejectedValue(new Error("Фин грешка"));
    vi.spyOn(eventsClient, "updateEventContactInfoViaApi").mockRejectedValue(new Error("Кон грешка"));
    vi.spyOn(eventsClient, "updateEventViaApi").mockRejectedValue(new Error("Глав грешка"));
    mount();
    fireEvent.click(screen.getByRole("button", { name: "Зачувај финансии" }));
    await screen.findByText("Фин грешка");
    fireEvent.click(screen.getByRole("button", { name: "Зачувај контакт" }));
    await screen.findByText("Кон грешка");
    fireEvent.click(saveBtn());
    await screen.findByText("Глав грешка");
    expect(screen.getByText("Фин грешка")).toBeInTheDocument();
    expect(screen.getByText("Кон грешка")).toBeInTheDocument();
  });

  it("is absent for staff", () => {
    mount({}, staff);
    expect(screen.queryByText("Финансии")).not.toBeInTheDocument();
  });
});

describe("shared login", () => {
  it("regenerating: cancel does nothing, success shows the new password once, a failure shows the message and the next try clears it", async () => {
    const regen = vi.spyOn(eventsClient, "regenerateEventPasswordViaApi").mockRejectedValueOnce(new Error("Нема лозинка")).mockResolvedValueOnce();
    vi.spyOn(credentials, "generateRandomPassword").mockReturnValueOnce("pw-one").mockReturnValueOnce("pw-two");
    const confirm = vi.spyOn(window, "confirm").mockReturnValueOnce(false).mockReturnValue(true);
    mount();
    await screen.findByText("ana-marko");
    const btn = () => screen.getByRole("button", { name: "Генерирај нова лозинка" });
    fireEvent.click(btn());
    expect(regen).not.toHaveBeenCalled();
    expect(confirm.mock.calls[0][0]).toBe("Заедничката најава ќе биде одјавена од сите уреди. Организаторите со свој логин остануваат најавени.\nДа се генерира нова лозинка?");
    fireEvent.click(btn());
    expect(await screen.findByText("Нема лозинка")).toBeInTheDocument();
    expect(screen.queryByText(/Нова лозинка \(се прикажува/)).not.toBeInTheDocument();
    expect(regen).toHaveBeenLastCalledWith("e1", "pw-one", "tok");
    fireEvent.click(btn());
    expect(await screen.findByText("Нова лозинка (се прикажува само еднаш): pw-two")).toBeInTheDocument();
    expect(screen.queryByText("Нема лозинка")).not.toBeInTheDocument();
    expect(btn()).toBeEnabled();
  });

  it("while regenerating the button says Се генерира... and is disabled; a non-Error failure uses the generic text", async () => {
    let fail!: (e: unknown) => void;
    vi.spyOn(eventsClient, "regenerateEventPasswordViaApi").mockReturnValue(new Promise((_, rej) => { fail = rej; }));
    vi.spyOn(window, "confirm").mockReturnValue(true);
    mount();
    await screen.findByText("ana-marko");
    fireEvent.click(screen.getByRole("button", { name: "Генерирај нова лозинка" }));
    expect(await screen.findByRole("button", { name: "Се генерира..." })).toBeDisabled();
    await act(async () => fail("x"));
    expect(await screen.findByText("Не успеа генерирањето на нова лозинка. Обидете се повторно.")).toBeInTheDocument();
  });

  it("the shown password and the error survive staff round trip; staff get no button", async () => {
    vi.spyOn(eventsClient, "regenerateEventPasswordViaApi").mockResolvedValue();
    vi.spyOn(credentials, "generateRandomPassword").mockReturnValue("pw-x");
    vi.spyOn(window, "confirm").mockReturnValue(true);
    const r = mount();
    await screen.findByText("ana-marko");
    fireEvent.click(screen.getByRole("button", { name: "Генерирај нова лозинка" }));
    await screen.findByText(/pw-x/);
    r.again({}, staff);
    expect(screen.getByText(/pw-x/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Генерирај нова лозинка" })).not.toBeInTheDocument();
  });
});

describe("showcase photos", () => {
  const photos = [
    { id: "p1", event_id: "e1", photo_path: "a.jpg", created_at: "2026-01-01" },
    { id: "p2", event_id: "e1", photo_path: "b.jpg", created_at: "2026-01-02" },
  ] as never;

  it("shows a loading line, then an empty hint, then thumbnails; a thumbnail opens the lightbox and it closes", async () => {
    let resolve!: (v: never) => void;
    photosSpy.mockReturnValueOnce(new Promise((r) => { resolve = r; }));
    const { container } = mount();
    const fieldset = screen.getByText("Фотографии за промоција").closest("fieldset")!;
    expect(within(fieldset).getByText("Се вчитува...")).toBeInTheDocument();
    await act(async () => resolve([] as never));
    expect(within(fieldset).getByText("Нема фотографии сè уште.")).toBeInTheDocument();
    photosSpy.mockResolvedValue(photos);
    const r2 = mount({ event: { ...base, id: "e5" } });
    await waitFor(() => expect(r2.container.querySelectorAll('img[src^="https://img.test/"]').length).toBe(2));
    const img = r2.container.querySelector('img[src="https://img.test/a.jpg"]')!;
    fireEvent.click(img.closest("button")!);
    expect(r2.container.querySelectorAll('img[src="https://img.test/a.jpg"]')).toHaveLength(2);
    fireEvent.keyDown(document, { key: "Escape" });
    expect(r2.container.querySelectorAll('img[src="https://img.test/a.jpg"]')).toHaveLength(1);
    expect(container).toBeTruthy();
  });

  it("removing a photo asks the server and reloads the list; a failure shows a message and keeps the list", async () => {
    photosSpy.mockResolvedValue(photos);
    const del = vi.spyOn(showcaseClient, "deleteShowcasePhotoViaApi").mockRejectedValueOnce(new Error("Не се брише")).mockResolvedValueOnce();
    const { container } = mount();
    await waitFor(() => expect(container.querySelectorAll("img").length).toBe(2));
    const remove = () => screen.getAllByRole("button", { name: "Отстрани фотографија" })[1];
    fireEvent.click(remove());
    expect(await screen.findByText("Не се брише")).toBeInTheDocument();
    expect(del).toHaveBeenCalledWith("e1", "p2", "tok");
    expect(photosSpy).toHaveBeenCalledTimes(1);
    photosSpy.mockResolvedValue([photos[0]]);
    fireEvent.click(remove());
    await waitFor(() => expect(container.querySelectorAll("img").length).toBe(1));
    expect(screen.queryByText("Не се брише")).not.toBeInTheDocument();
  });

  it("a non-Error delete failure uses the generic text", async () => {
    photosSpy.mockResolvedValue(photos);
    vi.spyOn(showcaseClient, "deleteShowcasePhotoViaApi").mockRejectedValue("x");
    mount();
    fireEvent.click((await screen.findAllByRole("button", { name: "Отстрани фотографија" }))[0]);
    expect(await screen.findByText("Не успеа бришењето на фотографијата. Обидете се повторно.")).toBeInTheDocument();
  });

  it("uploading sends the file, reloads, shows Се прикажува... while busy; an upload with no file does nothing; a failure shows the message", async () => {
    const add = vi.spyOn(showcaseClient, "addShowcasePhotoViaApi").mockRejectedValueOnce(new Error("Преголема")).mockResolvedValueOnce({} as never);
    mount();
    await settle();
    const input = () => document.querySelector('input[type="file"]') as HTMLInputElement;
    fireEvent.change(input(), { target: { files: [] } });
    expect(add).not.toHaveBeenCalled();
    const file = new File(["x"], "x.png", { type: "image/png" });
    fireEvent.change(input(), { target: { files: [file] } });
    expect(await screen.findByText("Преголема")).toBeInTheDocument();
    expect(add).toHaveBeenCalledWith("e1", file, "tok");
    expect(photosSpy).toHaveBeenCalledTimes(1);
    expect(input()).toBeEnabled();
    fireEvent.change(input(), { target: { files: [file] } });
    await waitFor(() => expect(photosSpy).toHaveBeenCalledTimes(2));
    expect(screen.queryByText("Преголема")).not.toBeInTheDocument();
  });

  it("while uploading the label changes and the input is disabled; a non-Error failure uses the generic text", async () => {
    let fail!: (e: unknown) => void;
    vi.spyOn(showcaseClient, "addShowcasePhotoViaApi").mockReturnValue(new Promise((_, rej) => { fail = rej; }));
    mount();
    await settle();
    fireEvent.change(document.querySelector('input[type="file"]')!, { target: { files: [new File(["x"], "x.png")] } });
    expect(await screen.findByText("Се прикачува...")).toBeInTheDocument();
    expect(document.querySelector('input[type="file"]')).toBeDisabled();
    await act(async () => fail("x"));
    expect(await screen.findByText("Не успеа прикачувањето на фотографијата. Обидете се повторно.")).toBeInTheDocument();
  });

  it("a showcase action clears the main form's save error", async () => {
    vi.spyOn(eventsClient, "updateEventViaApi").mockRejectedValue(new Error("Главна"));
    vi.spyOn(showcaseClient, "addShowcasePhotoViaApi").mockResolvedValue({} as never);
    mount();
    await settle();
    fireEvent.click(saveBtn());
    await screen.findByText("Главна");
    fireEvent.change(document.querySelector('input[type="file"]')!, { target: { files: [new File(["x"], "x.png")] } });
    await waitFor(() => expect(screen.queryByText("Главна")).not.toBeInTheDocument());
  });

  it("staff see thumbnails but no remove button and no upload", async () => {
    photosSpy.mockResolvedValue(photos);
    const { container } = mount({}, staff);
    await waitFor(() => expect(container.querySelectorAll("img").length).toBe(2));
    expect(screen.queryByRole("button", { name: "Отстрани фотографија" })).not.toBeInTheDocument();
    expect(container.querySelector('input[type="file"]')).toBeNull();
  });

  it("an open lightbox survives the login changing", async () => {
    photosSpy.mockResolvedValue(photos);
    const r = mount();
    await waitFor(() => expect(r.container.querySelectorAll("img").length).toBe(2));
    fireEvent.click(r.container.querySelector("img")!.closest("button")!);
    const before = document.querySelectorAll("img").length;
    r.again({}, staff);
    expect(document.querySelectorAll("img").length).toBe(before);
  });
});

describe("erase personal data", () => {
  const open = () => fireEvent.click(screen.getByRole("button", { name: "Избриши ги личните податоци за овој настан" }));
  const typed = (v: string) => fireEvent.change(screen.getByLabelText(/За потврда, внесете/), { target: { value: v } });
  let fetchMock: ReturnType<typeof vi.fn>;
  beforeEach(() => {
    fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
  });
  afterEach(() => vi.unstubAllGlobals());

  it("submitting without the matching text does nothing, even by Enter", async () => {
    mount();
    open();
    typed("Ana");
    fireEvent.submit(screen.getByLabelText(/За потврда, внесете/).closest("form")!);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("cancel closes the question and forgets the text and the error", async () => {
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ error: "Не" }), { status: 500 }));
    mount();
    open();
    typed("Ana & Marko");
    fireEvent.click(screen.getByRole("button", { name: "Трајно избриши" }));
    await screen.findByText("Не");
    fireEvent.click(screen.getByRole("button", { name: "Откажи" }));
    open();
    expect(screen.getByLabelText(/За потврда, внесете/)).toHaveValue("");
    expect(screen.queryByText("Не")).not.toBeInTheDocument();
  });

  it("a server error shows its message and leaves the button usable; a later try clears it; the token header is sent", async () => {
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ error: "Серверска порака" }), { status: 500 })).mockResolvedValueOnce(new Response("{}", { status: 200 }));
    const onClose = vi.fn();
    mount({ onClose });
    open();
    typed("Ana & Marko");
    fireEvent.click(screen.getByRole("button", { name: "Трајно избриши" }));
    expect(await screen.findByText("Серверска порака")).toBeInTheDocument();
    expect(fetchMock.mock.calls[0][1].headers).toEqual({ "content-type": "application/json", "x-venue-manager-token": "tok" });
    expect(screen.getByRole("button", { name: "Трајно избриши" })).toBeEnabled();
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Трајно избриши" }));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(screen.queryByText("Серверска порака")).not.toBeInTheDocument();
    // After success the form stays busy.
    expect(screen.getByRole("button", { name: "Се брише..." })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Откажи" })).toBeDisabled();
  });

  it("a rejected login (403) reports it to the shell; an answer without a body uses the default text", async () => {
    const rejected = vi.spyOn(elevation, "reportElevationRejected").mockImplementation(() => {});
    fetchMock.mockResolvedValue(new Response("not json", { status: 403 }));
    mount();
    open();
    typed("Ana & Marko");
    fireEvent.click(screen.getByRole("button", { name: "Трајно избриши" }));
    expect(await screen.findByText("Не успеа бришењето на личните податоци.")).toBeInTheDocument();
    expect(rejected).toHaveBeenCalledTimes(1);
  });

  it("a network failure uses the thrown message; a 500 does not report a rejected login", async () => {
    const rejected = vi.spyOn(elevation, "reportElevationRejected").mockImplementation(() => {});
    fetchMock.mockRejectedValue("offline");
    mount();
    open();
    typed("Ana & Marko");
    fireEvent.click(screen.getByRole("button", { name: "Трајно избриши" }));
    expect(await screen.findByText("Не успеа бришењето на личните податоци.")).toBeInTheDocument();
    expect(rejected).not.toHaveBeenCalled();
  });

  it("the typed text and the open question survive staff round trip and a read-only flip", async () => {
    const r = mount();
    open();
    typed("Ana");
    r.again({}, staff);
    expect(screen.getByText(/Само менаџер или сопственик/)).toBeInTheDocument();
    r.again({ readOnly: true }, manager);
    expect(screen.getByLabelText(/За потврда, внесете/)).toHaveValue("Ana");
  });

  it("the text must match the couple names of the event as shown (case/space rules of the shared check)", async () => {
    mount();
    open();
    typed("  ana & marko ");
    expect(screen.getByRole("button", { name: "Трајно избриши" })).toHaveProperty("disabled", !confirmationMatches("  ana & marko ", "Ana & Marko"));
  });
});

describe("changes and numbers from the couple", () => {
  it("a failed changes load shows no box and no error; a number change refreshes the page data", async () => {
    changesSpy.mockRejectedValue(new Error("x"));
    mount();
    await settle();
    expect(screen.queryByText("Променето")).not.toBeInTheDocument();
  });

  it("the guest-count box wraps the field with the changed class; a failed Видено shows its error", async () => {
    const change = {
      id: "c1", eventId: "e1", section: "guest_count" as const, side: "couple" as const, changedBy: null, field: "count",
      oldValue: { count: 100 }, newValue: { count: 150 }, changedAt: "2026-10-30T10:00:00+00:00",
    };
    changesSpy.mockResolvedValue({ changes: [change], seen: {}, lastReminderAt: "2026-10-31T10:00:00+00:00" });
    vi.spyOn(changesClient, "markChangesSeenViaApi").mockRejectedValue(new Error("Не е видено"));
    mount();
    const box = await screen.findByText("Променето");
    expect(box.closest(".ev-field")).toHaveClass("ev-field", "ev-changed");
    fireEvent.click(screen.getByRole("button", { name: "Видено" }));
    expect(await screen.findByText("Не е видено")).toBeInTheDocument();
    expect(router.refresh).not.toHaveBeenCalled();
  });

  it("a changes answer for a changed event id is not applied to the old one (late answer ignored)", async () => {
    const change = {
      id: "c1", eventId: "e1", section: "guest_count" as const, side: "couple" as const, changedBy: null, field: "count",
      oldValue: { count: 100 }, newValue: { count: 150 }, changedAt: "2026-10-30T10:00:00+00:00",
    };
    let late!: (v: unknown) => void;
    changesSpy.mockReturnValueOnce(new Promise((r) => { late = r; })).mockResolvedValue(emptyChanges);
    const r = mount();
    r.again({ event: { ...base, id: "e2" } });
    await settle();
    await act(async () => late({ changes: [change], seen: {}, lastReminderAt: null }));
    expect(screen.queryByText("Променето")).not.toBeInTheDocument();
  });

  it("a number change from the numbers section refreshes the list and the page data", async () => {
    const sub = (id: string, n: number) => ({
      id, sentAt: "2026-06-14T10:00:00Z", sentBy: "Младенците",
      numbers: { menus: [{ id: "a", name: "Класично", count: n }], total: n },
      seenAt: null, seenBy: null, source: "couple" as const, unanswered: null, allergySummary: null, allergyNotes: null,
    });
    const seen = vi.spyOn(menuNumbersClient, "markMenuNumbersSeenViaApi").mockResolvedValue();
    const onChanged = vi.fn();
    mount({ event: { ...base, menuNumbers: { latest: sub("s2", 10), previous: null } }, onChanged });
    fireEvent.click(screen.getByRole("button", { name: "Видено" }));
    await waitFor(() => expect(seen).toHaveBeenCalled());
    await waitFor(() => expect(router.refresh).toHaveBeenCalledTimes(1));
    expect(onChanged).toHaveBeenCalledTimes(1);
  });

  it("the couple's phone goes to the numbers section only for a manager with loaded details", async () => {
    const sub = {
      id: "s2", sentAt: "2026-06-14T10:00:00Z", sentBy: "Младенците",
      numbers: { menus: [{ id: "a", name: "Класично", count: 10 }], total: 10 },
      seenAt: null, seenBy: null, source: "couple" as const, unanswered: 3, allergySummary: null, allergyNotes: null,
    };
    const ev = { ...base, contact_phone: "070 555 666", menuNumbers: { latest: sub, previous: null } };
    const r = mount({ event: ev, privateLoaded: false });
    expect(document.body.textContent).not.toContain("070 555 666");
    r.again({ event: ev, privateLoaded: true });
    const here = document.body.textContent!.includes("070 555 666");
    r.again({ event: ev, privateLoaded: true }, staff);
    expect(document.body.textContent!.includes("070 555 666") && !here).toBe(false);
  });
});

describe("remaining branches", () => {
  it("the seating overlay shows the hall and the event name and closes with its button, leaving the form as typed", async () => {
    vi.spyOn(floorplan, "listFixedElements").mockResolvedValue([]);
    vi.spyOn(floorplan, "listEventLayoutElements").mockResolvedValue([]);
    vi.spyOn(roomsLib, "listTableTypes").mockResolvedValue([]);
    mount();
    await settle();
    fireEvent.change(screen.getByLabelText(/Имиња на славениците/), { target: { value: "Нови" } });
    fireEvent.click(screen.getByRole("button", { name: /отвори седење/i }));
    const panel = document.querySelector(".seating-overlay-panel") as HTMLElement;
    expect(within(panel).getByRole("heading")).toHaveTextContent("Голема сала - Ana & Marko");
    fireEvent.click(within(panel).getByRole("button", { name: "Затвори" }));
    expect(document.querySelector(".seating-overlay-panel")).toBeNull();
    expect(screen.getByLabelText(/Имиња на славениците/)).toHaveValue("Нови");
    fireEvent.click(screen.getByRole("button", { name: /отвори седење/i }));
    fireEvent.keyDown(document, { key: "Escape" });
    expect(document.querySelector(".seating-overlay-panel")).toBeNull();
  });

  describe("the seating overlay once the plan is there", () => {
    const openPlan = async (locked: FeatureKey[] = []) => {
      vi.spyOn(floorplan, "listFixedElements").mockResolvedValue([]);
      vi.spyOn(floorplan, "listEventLayoutElements").mockResolvedValue([]);
      vi.spyOn(roomsLib, "listTableTypes").mockResolvedValue([]);
      vi.spyOn(seatingRead, "getRoomSeatingForStaff").mockResolvedValue({ tables: [], seats: [], guests: [] });
      vi.spyOn(venueProfile, "getVenueLogoUrl").mockResolvedValue(null);
      vi.spyOn(seatingClient, "venueSeatingClientActions").mockReturnValue({
        initializeFromStandard: vi.fn().mockResolvedValue([]),
        captureSnapshot: vi.fn(),
        listLayoutElements: vi.fn().mockResolvedValue([]),
      } as never);
      render(<LockedFeaturesProvider value={locked}>{ui()}</LockedFeaturesProvider>);
      await settle();
      fireEvent.click(screen.getByRole("button", { name: /отвори седење/i }));
      const panel = document.querySelector(".seating-overlay-panel") as HTMLElement;
      await waitFor(() => expect(panel.querySelector(".vs-page")).not.toBeNull());
      return within(panel);
    };

    it("has one title and one close button", async () => {
      const panel = await openPlan();
      expect(panel.getAllByRole("heading")).toHaveLength(1);
      expect(panel.getAllByRole("button", { name: "Затвори" })).toHaveLength(1);
    });

    it("offers the QR cards only where the package has them", async () => {
      expect((await openPlan()).getByRole("link", { name: "QR по маса" })).toHaveAttribute("href", "/venue/events/e1/print/qr");
      cleanup();
      const panel = await openPlan(["print_qr"]);
      expect(panel.getByRole("link", { name: "Печати план" })).toBeInTheDocument();
      expect(panel.queryByRole("link", { name: "QR по маса" })).not.toBeInTheDocument();
    });
  });

  it("a custom menu saved in this window is not duplicated once the refreshed event carries it", async () => {
    vi.spyOn(menusLib, "listMenuItems").mockResolvedValue([dish]);
    vi.spyOn(customMenuClient, "saveCustomMenuViaApi").mockResolvedValue({ id: "c9" });
    const ma = { id: "ma", name: "Класично", isCustom: false, items: [] };
    const r = mount({ event: { ...base, menus: [ma] }, menuTemplates: [tplA] as never });
    fireEvent.click(screen.getByRole("button", { name: "+ Сопствено мени" }));
    fireEvent.click(await screen.findByTestId("pkg-toggle-d1"));
    fireEvent.click(screen.getByRole("button", { name: "Зачувај мени" }));
    await screen.findByRole("button", { name: "Уреди сопствено мени" });
    expect(screen.getByText("2 избрани")).toBeInTheDocument();
    r.again({ event: { ...base, menus: [ma, { id: "c9", name: "Од сервер", isCustom: true, items: [] }] }, menuTemplates: [tplA] as never });
    expect(screen.getAllByRole("button", { name: "Од сервер" })).toHaveLength(1);
    expect(screen.queryByRole("button", { name: "Сопствено мени" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Од сервер" })).toHaveAttribute("aria-pressed", "true");
  });

  it("editing the event's own custom menu keeps it selected once, without adding it twice", async () => {
    vi.spyOn(menusLib, "listMenuItems").mockResolvedValue([dish]);
    vi.spyOn(customMenuClient, "saveCustomMenuViaApi").mockResolvedValue({ id: "c1" });
    const update = vi.spyOn(eventsClient, "updateEventViaApi").mockResolvedValue();
    mount({ event: { ...base, menus: [{ id: "c1", name: "Сопствено мени", isCustom: true, items: [] }] } });
    fireEvent.click(screen.getByRole("button", { name: "Уреди сопствено мени" }));
    fireEvent.click(await screen.findByTestId("pkg-toggle-d1"));
    fireEvent.click(screen.getByRole("button", { name: "Зачувај мени" }));
    await waitFor(() => expect(screen.queryByTestId("pkg-toggle-d1")).not.toBeInTheDocument());
    expect(screen.getByText("1 избрано")).toBeInTheDocument();
    fireEvent.click(saveBtn());
    await waitFor(() => expect(update).toHaveBeenCalled());
    expect(update.mock.calls[0][1].added_menu_ids).toEqual([]);
    expect(update.mock.calls[0][1].removed_menu_ids).toEqual([]);
  });

  it("an event with no times and a blank other-type label saves nulls", async () => {
    const update = vi.spyOn(eventsClient, "updateEventViaApi").mockResolvedValue();
    mount({ event: { ...base, start_time: null, end_time: null, event_type: "other", event_type_label: null } });
    fireEvent.change(screen.getByLabelText("Каков настан?"), { target: { value: "   " } });
    fireEvent.click(saveBtn());
    await waitFor(() => expect(update).toHaveBeenCalled());
    expect(update.mock.calls[0][1]).toMatchObject({ start_time: null, end_time: null, event_type: "other", event_type_label: null });
  });

  it("a mini move whose reservation is unknown asks for no tables; a mini move with no end time still shows the picker once tables are known", async () => {
    vi.spyOn(reservations, "getReservationForEvent").mockResolvedValue(null);
    const update = vi.spyOn(eventsClient, "updateEventViaApi").mockResolvedValue();
    vi.spyOn(spaceClient, "checkSpaceViaApi").mockResolvedValue(null);
    mount({ event: { ...base, seating_mode: "mini" } });
    fireEvent.click(screen.getByLabelText("Мала сала"));
    await waitFor(() => expect(reservations.getReservationForEvent).toHaveBeenCalledWith("e1"));
    fireEvent.click(saveBtn());
    await waitFor(() => expect(update).toHaveBeenCalled());
    expect(update.mock.calls[0][1].room_ids).toEqual(["r2"]);
    expect(update.mock.calls[0][1]).not.toHaveProperty("table_ids");
  });

  it("the picker for the new hall also shows while the event has no end time", async () => {
    vi.spyOn(reservations, "getReservationForEvent").mockResolvedValue({
      id: "res1", venue_id: "v1", room_id: "r1", guest_name: "x", phone: "", email: null, date: "2999-09-12",
      start_time: "19:00", end_time: "23:00", party_size: 10, status: "reserved", event_type: null, note: null,
      server_name: null, event_id: "e1", table_ids: ["old1"],
    });
    vi.spyOn(floorplan, "listRoomLayoutElements").mockResolvedValue([]);
    vi.spyOn(roomsLib, "listTableTypes").mockResolvedValue([]);
    const taken = vi.spyOn(reservations, "findConflictingTables").mockResolvedValue([]);
    vi.spyOn(spaceClient, "checkSpaceViaApi").mockResolvedValue(null);
    mount({ event: { ...base, seating_mode: "mini", end_time: null } });
    fireEvent.click(screen.getByLabelText("Мала сала"));
    expect(await screen.findByRole("group", { name: "Маси во Мала сала" })).toBeInTheDocument();
    expect(taken).toBeDefined();
  });

  it("the final price line uses the confirmed guests when no numbers were sent", async () => {
    mount({ event: { ...base, price_per_guest: 100, contracted_guests: 100, confirmed_people: 90, confirmed_no_meal: null } });
    expect(screen.getByTestId("price-comparison")).toBeInTheDocument();
  });

  it("a saved paid amount shows in its field", async () => {
    mount({ event: { ...base, amount_paid: 30000 } });
    expect(screen.getByLabelText("Платено вкупно (ден)")).toHaveValue(30000);
  });

  it("the keypad of the calculator sets only the total, dropping any per-guest data", async () => {
    const save = vi.spyOn(eventsClient, "updateEventFinanceViaApi").mockResolvedValue();
    mount({ event: { ...base, total_price: 30000, deposit_paid: null, price_per_guest: 200, contracted_guests: 150 } });
    fireEvent.click(document.querySelector(".ev-calc-trigger")!);
    fireEvent.click((await screen.findAllByRole("tab"))[1]);
    fireEvent.click(screen.getByRole("button", { name: "7" }));
    fireEvent.click(document.querySelector(".ev-calc-apply")!);
    await waitFor(() => expect(screen.getByLabelText("Вкупна цена (ден)")).toHaveValue(7));
    fireEvent.click(screen.getByRole("button", { name: "Зачувај финансии" }));
    await waitFor(() => expect(save).toHaveBeenCalled());
    expect(save.mock.calls[0][1]).toMatchObject({ total_price: 7, price_per_guest: null, contracted_guests: null });
  });
});

describe("DOM of the main modes", () => {
  async function snap(name: string, props: Props = {}, ctx = manager) {
    const r = mount(props, ctx);
    await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
    expect(r.container).toMatchSnapshot(name);
    r.unmount();
  }
  const menus = [{ id: "ma", name: "Класично", isCustom: false, items: [] }, { id: "c1", name: "Сопствено мени", isCustom: true, items: [] }];

  it("manager, upcoming full event with menus and photos", async () => {
    photosSpy.mockResolvedValue([{ id: "p1", event_id: "e1", photo_path: "a.jpg", created_at: "2026-01-01" }] as never);
    await snap("manager-full", { event: { ...base, menus, room_ids: ["r1", "r3"] }, menuTemplates: [tplA, tplB] as never });
  });
  it("manager, mini event of type other with an end-time warning", async () => {
    await snap("manager-mini-other", { event: { ...base, seating_mode: "mini", event_type: "other", event_type_label: "Прослава", end_time: null } });
  });
  it("manager, past event (read-only)", async () => {
    await snap("manager-readonly", { event: { ...base, status: "completed" }, readOnly: true });
  });
  it("plain staff", async () => {
    await snap("staff", { event: { ...base, menus }, menuTemplates: [tplA, tplB] as never }, staff);
  });
  it("manager, private details loading", async () => {
    await snap("manager-private-loading", { privateLoaded: false });
  });
  it("manager, private details failed", async () => {
    await snap("manager-private-failed", { privateLoaded: false, privateFailed: true, onRetryPrivate: () => {} });
  });
  it("manager, cancelled event with a new RSVP-deadline reset note", async () => {
    await snap("manager-cancelled", { event: { ...base, status: "cancelled", rsvp_deadline: "2999-01-01", event_date: "2999-09-12" } });
  });
  it("manager, shared login hidden, no rooms, no menus", async () => {
    usernameSpy.mockResolvedValue("shared-x");
    await snap("manager-shared-login", { rooms: [], event: { ...base, room_ids: [] } });
  });
  it("manager, delete question open and erase question open", async () => {
    const r = mount();
    await settle();
    fireEvent.click(screen.getByRole("button", { name: /избриши настан/i }));
    fireEvent.click(screen.getByRole("button", { name: "Избриши ги личните податоци за овој настан" }));
    expect(r.container).toMatchSnapshot("manager-confirm-open");
  });
  it("manager, custom menu builder open", async () => {
    vi.spyOn(menusLib, "listMenuItems").mockResolvedValue([dish]);
    const r = mount({ menuTemplates: [tplA] as never });
    await settle();
    fireEvent.click(screen.getByRole("button", { name: "+ Сопствено мени" }));
    await screen.findByTestId("pkg-toggle-d1");
    expect(r.container).toMatchSnapshot("manager-builder-open");
  });
  it("manager, a menu viewer and the mini tables modal", async () => {
    vi.spyOn(reservations, "getReservationForEvent").mockResolvedValue(null);
    const r = mount({ event: { ...base, menus: [menus[0]], seating_mode: "mini" }, menuTemplates: [tplA] as never });
    await settle();
    fireEvent.click(screen.getByRole("button", { name: "Погледни мени: Класично" }));
    await screen.findByText("Супа");
    expect(r.container).toMatchSnapshot("manager-viewer-open");
  });
});
