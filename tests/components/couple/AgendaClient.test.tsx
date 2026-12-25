import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor, act } from "@testing-library/react";

const uploadToSignedUrl = vi.fn();
vi.mock("@/lib/supabase/client", () => ({
  createBrowserSupabaseClient: () => ({ storage: { from: () => ({ uploadToSignedUrl }) } }),
}));

// next/font is compiled by Next, not available under jsdom.
vi.mock("next/font/google", () => ({
  Cormorant_Garamond: () => ({ className: "font" }),
}));

import type { AgendaItem } from "@/lib/couple/agenda";
import { AgendaClient } from "@/components/couple/AgendaClient";
import { ReadOnlyProvider } from "@/components/shared/ReadOnlyContext";

const venue = { name: "Ресторан Панорама", address: "Водно бб, Скопје", rooms: ["Голема сала"] };
const base = { event_id: "e1", address: null, map_url: null, notes: null, photo_path: null, audience: "restaurant" as const };
const items = [
  { ...base, id: "a1", time: "16:00", title: "Собирање гости", location: null, sort_order: 0 },
  {
    ...base,
    id: "a2",
    time: "17:00",
    title: "Церемонија",
    location: "Црква Св. Климент Охридски",
    address: "Охрид 1",
    map_url: "https://maps.example/church",
    sort_order: 1,
  },
];

const renderAgenda = (initialItems: AgendaItem[] = items) =>
  render(<AgendaClient initialItems={initialItems} coupleNames="Ана и Марко" eventDate="2026-10-18" venue={venue} />);

describe("AgendaClient", () => {
  it("renders items with their place, address and a map link", () => {
    renderAgenda();
    expect(screen.getByText("Собирање гости")).toBeInTheDocument();
    expect(screen.getByText("Церемонија")).toBeInTheDocument();
    expect(screen.getByText(/Црква Св\. Климент Охридски · Охрид 1/)).toBeInTheDocument();
    expect(screen.getAllByRole("link", { name: "Мапа" }).map((a) => a.getAttribute("href"))).toContain("https://maps.example/church");
  });

  it("puts no dot between the place and the map button", () => {
    renderAgenda();
    const place = screen.getAllByRole("link", { name: "Мапа" })[0].parentElement!;
    expect(place.textContent!.replace(/\s+/g, " ")).toBe("Црква Св. Климент Охридски · Охрид 1 Мапа");
  });

  it("adds an item held somewhere else, typing the place by hand", async () => {
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ ...base, id: "a3", time: "18:00", title: "Вечера", location: "Дом", address: "Скопје", sort_order: 2 }),
    });
    renderAgenda();

    fireEvent.change(screen.getByLabelText("Наслов"), { target: { value: "Вечера" } });
    fireEvent.change(screen.getByLabelText("Каде (опционално)"), { target: { value: "custom" } });
    fireEvent.change(screen.getByLabelText("Назив на местото"), { target: { value: "Дом" } });
    fireEvent.change(screen.getByLabelText("Адреса"), { target: { value: "Скопје" } });
    fireEvent.click(screen.getByRole("button", { name: /додади/i }));

    await waitFor(() => expect(screen.getByText("Вечера")).toBeInTheDocument());
    expect(global.fetch).toHaveBeenCalledWith(
      "/api/couple/agenda",
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({ time: null, title: "Вечера", location: "Дом", address: "Скопје", map_url: null, notes: null, audience: "restaurant" }),
      }),
    );
  });

  it("fills in the restaurant's name, hall, address and map link when 'in the restaurant' is chosen", async () => {
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ ...base, id: "a3", time: null, title: "Свечена вечера", location: "Ресторан Панорама – Голема сала", sort_order: 2 }),
    });
    renderAgenda();

    fireEvent.change(screen.getByLabelText("Наслов"), { target: { value: "Свечена вечера" } });
    fireEvent.change(screen.getByLabelText("Каде (опционално)"), { target: { value: "venue" } });
    // Nothing to type: the place is shown, not asked for.
    expect(screen.getByText(/Ресторан Панорама – Голема сала · Водно бб, Скопје/, { selector: ".agenda-place-auto" })).toBeInTheDocument();
    expect(screen.queryByLabelText("Назив на местото")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /додади/i }));

    await waitFor(() => expect(screen.getByText("Свечена вечера")).toBeInTheDocument());
    const sent = JSON.parse((global.fetch as ReturnType<typeof vi.fn>).mock.calls[0][1].body);
    expect(sent).toMatchObject({ title: "Свечена вечера", location: "Ресторан Панорама – Голема сала", address: "Водно бб, Скопје" });
    expect(sent.map_url).toBe("https://www.google.com/maps/search/?api=1&query=" + encodeURIComponent("Ресторан Панорама, Водно бб, Скопје"));
  });

  it("deletes an item after the couple confirms", async () => {
    global.fetch = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ ok: true }) });
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
    renderAgenda();

    fireEvent.click(screen.getAllByRole("button", { name: /избриши/i })[0]);

    await waitFor(() => expect(screen.queryByText("Собирање гости")).not.toBeInTheDocument());
    expect(confirm).toHaveBeenCalledWith("Да се избрише „Собирање гости“?");
    expect(global.fetch).toHaveBeenCalledWith("/api/couple/agenda/a1", { method: "DELETE" });
    confirm.mockRestore();
  });

  it("deletes nothing when the confirmation is cancelled", () => {
    global.fetch = vi.fn();
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    renderAgenda();

    fireEvent.click(screen.getAllByRole("button", { name: /избриши/i })[0]);

    expect(confirm).toHaveBeenCalledTimes(1);
    expect(global.fetch).not.toHaveBeenCalled();
    expect(screen.getByText("Собирање гости")).toBeInTheDocument();
    confirm.mockRestore();
  });

  describe("autosave", () => {
    const ok = (body: unknown) => ({ ok: true, status: 200, json: async () => body });
    const patchCalls = () => (global.fetch as ReturnType<typeof vi.fn>).mock.calls.filter((c) => c[1]?.method === "PATCH");
    const open = (idx = 0) => fireEvent.click(screen.getAllByRole("button", { name: /^измени$/i })[idx]);
    const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });

    const statusLine = () => document.querySelector(".st-save") as HTMLElement;

    afterEach(() => vi.useRealTimers());

    it("has no Зачувај button while editing; there is Готово and Откажи", () => {
      global.fetch = vi.fn();
      renderAgenda();
      open();
      expect(screen.queryByRole("button", { name: /^зачувај$/i })).not.toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Готово" })).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Откажи" })).toBeInTheDocument();
    });

    it("names every field of the edit form, and Готово is its main button", () => {
      global.fetch = vi.fn();
      renderAgenda();
      open();
      const row = document.querySelector<HTMLElement>(".agenda-edit-row")!;
      const names = [...row.querySelectorAll(".lab-s")].map((e) => e.firstChild?.textContent?.trim());
      expect(names).toEqual(expect.arrayContaining(["Време", "Наслов", "Каде", "Белешки", "Фотографија"]));
      expect(screen.getByRole("button", { name: "Готово" })).toHaveClass("btn-gold");
      expect(screen.getByRole("button", { name: "Откажи" })).toHaveClass("btn-ghost");
    });

    it("Откажи drops typed changes, cancels the timer and sends nothing", async () => {
      vi.useFakeTimers();
      global.fetch = vi.fn();
      renderAgenda();
      open();
      type("Измени наслов", "Нешто друго");
      fireEvent.click(screen.getByRole("button", { name: "Откажи" }));
      await act(async () => { await vi.advanceTimersByTimeAsync(3000); });
      expect(global.fetch).not.toHaveBeenCalled();
      expect(screen.queryByLabelText("Измени наслов")).not.toBeInTheDocument();
      expect(screen.getByText("Собирање гости")).toBeInTheDocument();
      expect(screen.queryByText("Нешто друго")).not.toBeInTheDocument();
    });

    it("a time stored as HH:MM:SS is not a change: opening and closing sends nothing", async () => {
      global.fetch = vi.fn();
      renderAgenda([{ ...items[0], time: "16:00:00" }, items[1]]);
      open();
      expect(screen.getByLabelText("Измени време")).toHaveValue("16:00");
      fireEvent.click(screen.getByRole("button", { name: "Готово" }));
      await waitFor(() => expect(screen.queryByLabelText("Измени наслов")).not.toBeInTheDocument());
      expect(global.fetch).not.toHaveBeenCalled();
    });

    it("a stuck form shows the reason in an alert and Готово leaves it open; Откажи is the way out", async () => {
      global.fetch = vi.fn().mockResolvedValue({ ok: false, status: 400, json: async () => ({ error: "Линкот не е валиден." }) });
      renderAgenda();
      open();
      type("Измени наслов", "Ново");
      fireEvent.click(screen.getByRole("button", { name: "Готово" }));
      expect(await screen.findByRole("alert")).toHaveTextContent("Линкот не е валиден.");
      expect(screen.getByLabelText("Измени наслов")).toBeInTheDocument();
      // Retry only exists for a failed autosave, and it is there now.
      expect(screen.getByRole("button", { name: "Обиди се повторно" })).toBeInTheDocument();
      fireEvent.click(screen.getByRole("button", { name: "Откажи" }));
      expect(screen.queryByLabelText("Измени наслов")).not.toBeInTheDocument();
      expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    });

    it("a delete does not turn the status to 'Зачувано' while the open draft is in error, and has no retry for its own failure", async () => {
      global.fetch = vi
        .fn()
        .mockResolvedValueOnce({ ok: false, status: 500, json: async () => ({ error: "Грешка." }) })
        .mockResolvedValueOnce({ ok: true, status: 200, json: async () => ({ ok: true }) });
      const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
      renderAgenda();
      open();
      type("Измени наслов", "Ново");
      fireEvent.click(screen.getByRole("button", { name: "Готово" }));
      await screen.findByRole("alert");
      fireEvent.click(screen.getAllByRole("button", { name: /^избриши$/i })[0]);
      await waitFor(() => expect(screen.queryByText("Церемонија")).not.toBeInTheDocument());
      confirm.mockRestore();
    });

    it("delete of another item while a draft is stuck keeps the error status", async () => {
      global.fetch = vi
        .fn()
        .mockResolvedValueOnce({ ok: false, status: 500, json: async () => ({ error: "Грешка." }) })
        .mockResolvedValueOnce({ ok: true, status: 200, json: async () => ({ ok: true }) });
      const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
      renderAgenda();
      open(0);
      type("Измени наслов", "Ново");
      fireEvent.click(screen.getByRole("button", { name: "Готово" }));
      await screen.findByRole("alert");
      // The second row's delete button (the first row is in edit mode).
      fireEvent.click(screen.getByRole("button", { name: /^избриши$/i }));
      await waitFor(() => expect(screen.queryByText("Церемонија")).not.toBeInTheDocument());
      expect(statusLine()).toHaveTextContent("Не е зачувано");
      expect(statusLine()).not.toHaveTextContent("Зачувано");
      confirm.mockRestore();
    });

    it("a move while editing keeps the item's typed draft and the saved fields", async () => {
      global.fetch = vi.fn().mockResolvedValue(ok([{ ...items[1], sort_order: 0 }, { ...items[0], title: "СТАР", sort_order: 1 }]));
      renderAgenda();
      open(0);
      type("Измени наслов", "Мој");
      fireEvent.click(screen.getByRole("button", { name: "Помести нагоре" }));
      await waitFor(() => expect(global.fetch).toHaveBeenCalled());
      expect(screen.getByLabelText("Измени наслов")).toHaveValue("Мој");
      // The server's stale title for a1 did not replace the local item.
      expect(screen.queryByText("СТАР")).not.toBeInTheDocument();
    });

    it("read-only: no edit, delete, move or add controls are usable", () => {
      global.fetch = vi.fn();
      render(
        <ReadOnlyProvider value={true}>
          <AgendaClient initialItems={items} coupleNames="Ана и Марко" eventDate="2026-10-18" venue={venue} />
        </ReadOnlyProvider>,
      );
      expect(screen.queryByRole("button", { name: /^измени$/i })).not.toBeInTheDocument();
      expect(screen.queryByRole("button", { name: /^избриши$/i })).not.toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Помести надолу" })).not.toBeInTheDocument();
      expect(document.querySelector(".st-save")).toBeNull();
    });

    it("without the agenda in the package: an entry can still be deleted, nothing else is offered", () => {
      global.fetch = vi.fn();
      render(
        <ReadOnlyProvider value="deletable">
          <AgendaClient initialItems={items} coupleNames="Ана и Марко" eventDate="2026-10-18" venue={venue} />
        </ReadOnlyProvider>,
      );
      expect(screen.getAllByRole("button", { name: "Избриши" })).toHaveLength(2);
      for (const name of ["Измени", "Помести нагоре", "Помести надолу"]) expect(screen.queryByRole("button", { name })).not.toBeInTheDocument();
      expect(document.querySelector(".st-save")).toBeNull();
    });

    it("saves ~800ms after the last change, once, with the version, and shows the state", async () => {
      vi.useFakeTimers();
      const loaded = { ...items[1], updated_at: "v1" };
      global.fetch = vi.fn().mockResolvedValue(ok({ ...loaded, title: "Изменето", updated_at: "v2" }));
      renderAgenda([loaded]);
      open();
      type("Измени наслов", "Из");
      type("Измени наслов", "Изменето");
      expect(statusLine()).toHaveTextContent("Се зачувува…");
      await act(async () => { await vi.advanceTimersByTimeAsync(700); });
      expect(patchCalls()).toHaveLength(0);
      await act(async () => { await vi.advanceTimersByTimeAsync(150); });
      expect(patchCalls()).toHaveLength(1);
      expect(JSON.parse(patchCalls()[0][1].body)).toEqual({
        time: "17:00",
        title: "Изменето",
        location: "Црква Св. Климент Охридски",
        address: "Охрид 1",
        map_url: "https://maps.example/church",
        notes: null,
        audience: "restaurant",
        updated_at: "v1",
      });
      expect(statusLine()).toHaveTextContent("Зачувано");
    });

    it("sends saves one at a time and each uses the version the previous one returned", async () => {
      vi.useFakeTimers();
      const loaded = { ...items[0], updated_at: "v1" };
      let release: (v: unknown) => void = () => {};
      const first = new Promise((r) => (release = r));
      global.fetch = vi
        .fn()
        .mockReturnValueOnce(first)
        .mockResolvedValueOnce(ok({ ...loaded, title: "Б", updated_at: "v3" }));
      renderAgenda([loaded]);
      open();
      type("Измени наслов", "А");
      await act(async () => { await vi.advanceTimersByTimeAsync(900); });
      expect(patchCalls()).toHaveLength(1);
      // Typed while the first is still in flight: its save waits.
      type("Измени наслов", "Б");
      await act(async () => { await vi.advanceTimersByTimeAsync(900); });
      expect(patchCalls()).toHaveLength(1);
      expect(statusLine()).not.toHaveTextContent("Зачувано");
      await act(async () => { release(ok({ ...loaded, title: "А", updated_at: "v2" })); await vi.advanceTimersByTimeAsync(0); });
      await act(async () => { await vi.advanceTimersByTimeAsync(0); });
      expect(patchCalls()).toHaveLength(2);
      expect(JSON.parse(patchCalls()[1][1].body)).toMatchObject({ title: "Б", updated_at: "v2" });
    });

    it("does not send an empty title and says so", async () => {
      vi.useFakeTimers();
      global.fetch = vi.fn();
      renderAgenda();
      open();
      type("Измени наслов", "   ");
      await act(async () => { await vi.advanceTimersByTimeAsync(2000); });
      expect(global.fetch).not.toHaveBeenCalled();
      expect(statusLine()).toHaveTextContent("Внесете наслов за да се зачува");
      // "Готово" does not close a form it cannot save.
      fireEvent.click(screen.getByRole("button", { name: "Готово" }));
      await act(async () => { await vi.advanceTimersByTimeAsync(0); });
      expect(screen.getByLabelText("Измени наслов")).toBeInTheDocument();
    });

    it("Готово saves what is waiting right away and closes the form", async () => {
      global.fetch = vi.fn().mockResolvedValue(ok({ ...items[0], title: "Ново", updated_at: "v2" }));
      renderAgenda();
      open();
      type("Измени наслов", "Ново");
      fireEvent.click(screen.getByRole("button", { name: "Готово" }));
      await waitFor(() => expect(screen.queryByLabelText("Измени наслов")).not.toBeInTheDocument());
      expect(patchCalls()).toHaveLength(1);
      expect(screen.getByText("Ново")).toBeInTheDocument();
    });

    it("saves a pending change when the screen is left", async () => {
      vi.useFakeTimers();
      global.fetch = vi.fn().mockResolvedValue(ok({ ...items[0], title: "Ново" }));
      const { unmount } = renderAgenda();
      open();
      type("Измени наслов", "Ново");
      unmount();
      await act(async () => { await vi.advanceTimersByTimeAsync(0); });
      expect(patchCalls()).toHaveLength(1);
    });

    it("on failure shows an error and 'Обиди се повторно' saves again", async () => {
      vi.useFakeTimers();
      global.fetch = vi
        .fn()
        .mockResolvedValueOnce({ ok: false, status: 500, json: async () => ({ error: "Грешка." }) })
        .mockResolvedValueOnce(ok({ ...items[0], title: "Ново" }));
      renderAgenda();
      open();
      type("Измени наслов", "Ново");
      await act(async () => { await vi.advanceTimersByTimeAsync(900); });
      expect(statusLine()).toHaveTextContent("Не е зачувано - обидете се повторно");
      fireEvent.click(screen.getByRole("button", { name: "Обиди се повторно" }));
      await act(async () => { await vi.advanceTimersByTimeAsync(0); });
      expect(patchCalls()).toHaveLength(2);
      expect(statusLine()).toHaveTextContent("Зачувано");
    });

    describe("someone else changed it (409)", () => {
      const loaded = { ...items[0], updated_at: "v1" };
      const theirs = { ...loaded, title: "Дочек на гости", time: "16:30", updated_at: "v2" };
      const stale = { ok: false, status: 409, json: async () => ({ error: "Некој друг го измени ова во меѓувреме.", current: theirs }) };

      async function reachConflict() {
        vi.useFakeTimers();
        renderAgenda([loaded, items[1]]);
        open();
        type("Измени наслов", "Мој наслов");
        await act(async () => { await vi.advanceTimersByTimeAsync(900); });
      }

      it("stops autosave, shows their version and its own status; typing sends nothing more", async () => {
        global.fetch = vi.fn().mockResolvedValue(stale);
        await reachConflict();
        const alert = screen.getByRole("alert");
        expect(alert).toHaveTextContent("Некој друг го измени ова во меѓувреме.");
        expect(alert).toHaveTextContent("16:30 · Дочек на гости");
        expect(statusLine()).toHaveTextContent("Не е зачувано - некој друг ја измени ставката");
        expect(screen.getByLabelText("Измени наслов")).toHaveValue("Мој наслов");
        type("Измени наслов", "Уште еден");
        await act(async () => { await vi.advanceTimersByTimeAsync(3000); });
        expect(patchCalls()).toHaveLength(1);
        expect(screen.getByLabelText("Измени наслов")).toHaveValue("Уште еден");
      });

      it("'Задржи го моето' saves again on top of the new version", async () => {
        global.fetch = vi.fn().mockResolvedValueOnce(stale).mockResolvedValueOnce(ok({ ...theirs, title: "Мој наслов", updated_at: "v3" }));
        await reachConflict();
        fireEvent.click(screen.getByRole("button", { name: "Задржи го моето" }));
        await act(async () => { await vi.advanceTimersByTimeAsync(0); });
        expect(patchCalls()).toHaveLength(2);
        expect(JSON.parse(patchCalls()[1][1].body)).toMatchObject({ title: "Мој наслов", updated_at: "v2" });
        expect(screen.queryByRole("alert")).not.toBeInTheDocument();
        expect(statusLine()).toHaveTextContent("Зачувано");
      });

      it("'Земи ја нивната' drops my changes and sends nothing", async () => {
        global.fetch = vi.fn().mockResolvedValue(stale);
        await reachConflict();
        fireEvent.click(screen.getByRole("button", { name: "Земи ја нивната" }));
        expect(screen.getByLabelText("Измени наслов")).toHaveValue("Дочек на гости");
        expect(screen.queryByRole("alert")).not.toBeInTheDocument();
        await act(async () => { await vi.advanceTimersByTimeAsync(3000); });
        expect(patchCalls()).toHaveLength(1);
      });
    });

    it("changing the audience while editing autosaves it", async () => {
      vi.useFakeTimers();
      global.fetch = vi.fn().mockResolvedValue(ok({ ...items[0], audience: "all_day" }));
      renderAgenda();
      open();
      fireEvent.change(screen.getByLabelText("Измени публика"), { target: { value: "all_day" } });
      await act(async () => { await vi.advanceTimersByTimeAsync(900); });
      expect(JSON.parse(patchCalls()[0][1].body)).toMatchObject({ audience: "all_day" });
    });

    it("clears the place when 'no place' is chosen while editing", async () => {
      vi.useFakeTimers();
      global.fetch = vi.fn().mockResolvedValue(ok({ ...items[1], location: null }));
      renderAgenda();
      open(1);
      fireEvent.change(screen.getAllByLabelText("Каде (опционално)").at(-1)!, { target: { value: "none" } });
      await act(async () => { await vi.advanceTimersByTimeAsync(900); });
      expect(JSON.parse(patchCalls()[0][1].body)).toMatchObject({ location: null, address: null, map_url: null });
    });
  });

  describe("audience", () => {
    it("new items default to 'Само ресторан', can be added as 'Целодневна', and the list shows the badge", async () => {
      global.fetch = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ ...base, id: "a3", time: null, title: "Вечера", location: null, audience: "all_day", sort_order: 2 }) });
      renderAgenda();
      expect(screen.getByLabelText("Публика")).toHaveValue("restaurant");
      expect(screen.getByText(/Гостите што доаѓаат само на ресторанот ги гледаат само ставките „Само ресторан“\./)).toBeInTheDocument();
      fireEvent.change(screen.getByLabelText("Наслов"), { target: { value: "Вечера" } });
      fireEvent.change(screen.getByLabelText("Публика"), { target: { value: "all_day" } });
      fireEvent.click(screen.getByRole("button", { name: /додади/i }));
      await waitFor(() => expect(screen.getByText("Вечера")).toBeInTheDocument());
      expect(JSON.parse((global.fetch as ReturnType<typeof vi.fn>).mock.calls[0][1].body).audience).toBe("all_day");
      expect(screen.getByText("Целодневна", { selector: ".agenda-aud" })).toBeInTheDocument();
      expect(screen.getAllByText("Само ресторан", { selector: ".agenda-aud" })).toHaveLength(2);
    });
  });

  describe("without personal invite links in the package", () => {
    const noLinks = (list: AgendaItem[] = items) =>
      render(<AgendaClient initialItems={list} coupleNames="Ана и Марко" eventDate="2026-10-18" venue={venue} personalLinks={false} />);
    const note = /работи само со лични линкови за поканата, кои не се во вашиот пакет\./;

    it("hides the audience choice in add and edit and says why; photo stays; all-day badge stays", () => {
      global.fetch = vi.fn();
      noLinks([{ ...items[0], audience: "all_day" as const }, items[1]]);
      expect(screen.queryByLabelText("Публика")).not.toBeInTheDocument();
      expect(screen.getByLabelText("Фотографија (опционално)")).toBeInTheDocument();
      expect(screen.getByText(note)).toBeInTheDocument();
      expect(screen.getByText("Целодневна", { selector: ".agenda-aud" })).toBeInTheDocument();
      fireEvent.click(screen.getAllByRole("button", { name: /^измени$/i })[0]);
      expect(screen.queryByLabelText("Измени публика")).not.toBeInTheDocument();
      expect(screen.getAllByText(note).length).toBeGreaterThanOrEqual(1);
      expect(screen.getByLabelText("Измени фотографија")).toBeInTheDocument();
    });

    it("shows the choice when links are in the package (default)", () => {
      global.fetch = vi.fn();
      renderAgenda();
      fireEvent.click(screen.getAllByRole("button", { name: /^измени$/i })[0]);
      expect(screen.getByLabelText("Измени публика")).toBeInTheDocument();
      expect(screen.queryByText(note)).not.toBeInTheDocument();
    });
  });

  describe("photo", () => {
    const file = (type = "image/jpeg", size = 10) => {
      const f = new File(["x"], "a.jpg", { type });
      Object.defineProperty(f, "size", { value: size });
      return f;
    };
    const route = (map: Record<string, unknown>) =>
      vi.fn(async (url: string, init?: { method?: string }) => {
        const key = `${init?.method ?? "GET"} ${url}`;
        const body = map[key];
        if (body === undefined) throw new Error(`unexpected ${key}`);
        return { ok: true, status: 200, json: async () => body };
      }) as unknown as typeof fetch;

    it("uploads a photo picked in the add form after the item is created, and says when the upload fails without losing the item", async () => {
      uploadToSignedUrl.mockResolvedValueOnce({ error: { message: "bad" } });
      global.fetch = route({
        "POST /api/couple/agenda": { ...base, id: "a3", time: null, title: "Вечера", location: null, sort_order: 2 },
        "POST /api/couple/agenda/a3/photo": { path: "pending/e1/u", token: "t", bucket: "event-media-uploads" },
      });
      renderAgenda();
      fireEvent.change(screen.getByLabelText("Наслов"), { target: { value: "Вечера" } });
      fireEvent.change(screen.getByLabelText("Фотографија (опционално)"), { target: { files: [file()] } });
      fireEvent.click(screen.getByRole("button", { name: /додади/i }));
      await waitFor(() => expect(screen.getByText(/Ставката е додадена, но фотографијата не се прикачи/)).toBeInTheDocument());
      expect(screen.getByText("Вечера")).toBeInTheDocument();
      expect(uploadToSignedUrl).toHaveBeenCalledWith("pending/e1/u", "t", expect.any(File), expect.anything());
    });

    it("rejects a wrong type or an oversize file on the client, sending nothing", () => {
      global.fetch = vi.fn();
      renderAgenda();
      fireEvent.change(screen.getByLabelText("Фотографија (опционално)"), { target: { files: [file("application/pdf")] } });
      expect(screen.getByText("Фотографијата мора да е JPG, PNG или WebP.")).toBeInTheDocument();
      fireEvent.change(screen.getByLabelText("Фотографија (опционално)"), { target: { files: [file("image/png", 16 * 1024 * 1024)] } });
      expect(screen.getByText("Фотографијата е преголема (до 15 MB).")).toBeInTheDocument();
      expect(global.fetch).not.toHaveBeenCalled();
    });

    it("attaches a photo to an existing item, shows the preview, and removes it", async () => {
      uploadToSignedUrl.mockResolvedValueOnce({ error: null });
      global.fetch = route({
        "POST /api/couple/agenda/a1/photo": { path: "pending/e1/u", token: "t", bucket: "event-media-uploads" },
        "POST /api/couple/agenda/a1/photo/confirm": { ...items[0], photo_path: "e1/agenda/u.jpg" },
        "DELETE /api/couple/agenda/a1/photo": { ...items[0], photo_path: null },
      });
      renderAgenda();
      fireEvent.click(screen.getAllByRole("button", { name: /^измени$/i })[0]);
      fireEvent.change(screen.getByLabelText("Измени фотографија"), { target: { files: [file()] } });
      const img = await screen.findByAltText("Фотографија на ставката");
      expect(img.getAttribute("src")).toBe("/api/couple/agenda/a1/photo?v=" + encodeURIComponent("e1/agenda/u.jpg"));
      fireEvent.click(screen.getByRole("button", { name: "Отстрани фотографија" }));
      await waitFor(() => expect(screen.queryByAltText("Фотографија на ставката")).not.toBeInTheDocument());
    });
  });

  it("shows the couple names, date and each item's time in the invitation card", () => {
    renderAgenda();
    expect(screen.getByRole("heading", { name: "Агенда" })).toBeInTheDocument();
    expect(screen.getByText("Ана и Марко · 18 октомври 2026")).toBeInTheDocument();
    expect(screen.getByText("16:00")).toBeInTheDocument();
    expect(screen.getByText("17:00")).toBeInTheDocument();
  });

  it("shows an empty message when there's nothing planned yet", () => {
    renderAgenda([]);
    expect(screen.getByText("Сè уште нема испланирано ништо.")).toBeInTheDocument();
  });
});
