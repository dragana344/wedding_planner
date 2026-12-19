import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { NotesClient } from "@/components/couple/NotesClient";
import type { Note } from "@/lib/couple/notes";

const notes: Note[] = [
  {
    id: "n1",
    event_id: "e1",
    title: "Прашања за локал",
    content: "Дали е слободен датумот?",
    created_at: "2026-01-01T10:00:00.000Z",
    updated_at: "2026-01-01T10:00:00.000Z",
  },
  {
    id: "n2",
    event_id: "e1",
    title: "Идеи за декорација",
    content: "Цветни аранжмани",
    created_at: "2026-01-02T10:00:00.000Z",
    updated_at: "2026-01-02T10:00:00.000Z",
  },
];

describe("NotesClient", () => {
  it("keeps the editor folded while there are notes; a note opens it, its header folds it again", async () => {
    global.fetch = vi.fn();
    render(<NotesClient coupleNames="Ана и Марко" initialNotes={notes} />);
    expect(screen.getByRole("button", { name: /нова белешка/i })).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByLabelText("Наслов")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Прашања за локал/ }));
    await waitFor(() => expect(screen.getByLabelText("Наслов")).toHaveValue("Прашања за локал"));
    const header = screen.getByRole("button", { name: /измени белешка/i });
    expect(header).toHaveAttribute("aria-expanded", "true");

    fireEvent.click(header);
    await waitFor(() => expect(screen.queryByLabelText("Наслов")).not.toBeInTheDocument());
  });

  it("renders the note count and list, filtered by search", () => {
    render(<NotesClient coupleNames="Ана и Марко" initialNotes={notes} />);

    expect(screen.getByText("2")).toBeInTheDocument();
    expect(screen.getByText("Прашања за локал")).toBeInTheDocument();
    expect(screen.getByText("Идеи за декорација")).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("Пребарај белешки"), { target: { value: "декор" } });
    expect(screen.queryByText("Прашања за локал")).not.toBeInTheDocument();
    expect(screen.getByText("Идеи за декорација")).toBeInTheDocument();
  });

  it("loads a note into the editor when selected", async () => {
    render(<NotesClient coupleNames="Ана и Марко" initialNotes={notes} />);

    fireEvent.click(screen.getByText("Идеи за декорација"));
    await waitFor(() => expect(screen.getByLabelText("Наслов")).toHaveValue("Идеи за декорација"));
    expect(screen.getByLabelText("Белешка")).toHaveValue("Цветни аранжмани");
  });

  it("starts a blank draft when clicking Нова белешка", async () => {
    render(<NotesClient coupleNames="Ана и Марко" initialNotes={notes} />);

    fireEvent.click(screen.getByText("Прашања за локал"));
    await waitFor(() => expect(screen.getByLabelText("Наслов")).toHaveValue("Прашања за локал"));

    fireEvent.click(screen.getByRole("button", { name: /зачувај и нова/i }));
    await waitFor(() => expect(screen.getByLabelText("Наслов")).toHaveValue(""));
    expect(screen.getByLabelText("Белешка")).toHaveValue("");
  });

  it("creates a new note via the form", async () => {
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        id: "n3",
        event_id: "e1",
        title: "Контакти",
        content: "ДЈ бендови",
        created_at: "2026-01-03T10:00:00.000Z",
        updated_at: "2026-01-03T10:00:00.000Z",
      }),
    });
    render(<NotesClient coupleNames="Ана и Марко" initialNotes={[]} />);

    fireEvent.change(screen.getByLabelText("Наслов"), { target: { value: "Контакти" } });
    fireEvent.change(screen.getByLabelText("Белешка"), { target: { value: "ДЈ бендови" } });
    fireEvent.click(screen.getByRole("button", { name: /^Зачувај$/i }));

    await waitFor(() =>
      expect(global.fetch).toHaveBeenCalledWith(
        "/api/couple/notes",
        expect.objectContaining({
          method: "POST",
          body: JSON.stringify({ title: "Контакти", content: "ДЈ бендови" }),
        })
      )
    );
  });

  it("asks before deleting a note; cancel deletes nothing", async () => {
    global.fetch = vi.fn();
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    render(<NotesClient coupleNames="Ана и Марко" initialNotes={notes} />);

    fireEvent.click(screen.getByText("Прашања за локал"));
    await waitFor(() => expect(screen.getByLabelText("Наслов")).toHaveValue("Прашања за локал"));
    fireEvent.click(screen.getByRole("button", { name: "Избриши" }));

    expect(confirm).toHaveBeenCalledWith("Да се избрише „Прашања за локал“?");
    expect(global.fetch).not.toHaveBeenCalled();
    expect(screen.getByLabelText("Наслов")).toHaveValue("Прашања за локал");
    confirm.mockRestore();
  });

  it("deletes the note once the couple confirms", async () => {
    global.fetch = vi.fn().mockResolvedValue({ ok: true, status: 200, json: async () => ({ ok: true }) });
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
    render(<NotesClient coupleNames="Ана и Марко" initialNotes={notes} />);

    fireEvent.click(screen.getByText("Прашања за локал"));
    await waitFor(() => expect(screen.getByLabelText("Наслов")).toHaveValue("Прашања за локал"));
    fireEvent.click(screen.getByRole("button", { name: "Избриши" }));

    await waitFor(() => expect(global.fetch).toHaveBeenCalledWith(expect.stringMatching(/^\/api\/couple\/notes\/n1\?updated_at=/), { method: "DELETE" }));
    await waitFor(() => expect(screen.queryByText("Прашања за локал")).not.toBeInTheDocument());
    confirm.mockRestore();
  });

  describe("someone else changed the note meanwhile (409)", () => {
    const theirs: Note = { ...notes[0], title: "Прашања за локалот", content: "Нивни текст", updated_at: "2026-01-05T09:00:00.000Z" };
    const stale = { ok: false, status: 409, json: async () => ({ error: "Некој друг го измени ова во меѓувреме.", current: theirs }) };

    async function typeAndGetConflict() {
      render(<NotesClient coupleNames="Ана и Марко" initialNotes={notes} />);
      fireEvent.click(screen.getByText("Прашања за локал"));
      await waitFor(() => expect(screen.getByLabelText("Наслов")).toHaveValue("Прашања за локал"));
      fireEvent.change(screen.getByLabelText("Белешка"), { target: { value: "Мој текст" } });
      fireEvent.click(screen.getByRole("button", { name: "Зачувај" }));
      return screen.findByRole("alert");
    }

    it("sends the version it loaded, then shows the new version above the editor and keeps the typed text", async () => {
      global.fetch = vi.fn().mockResolvedValueOnce(stale);
      const alert = await typeAndGetConflict();

      const [url, init] = (global.fetch as ReturnType<typeof vi.fn>).mock.calls[0];
      expect(url).toBe("/api/couple/notes/n1");
      expect(JSON.parse(init.body)).toEqual({ title: "Прашања за локал", content: "Мој текст", updated_at: "2026-01-01T10:00:00.000Z" });

      expect(alert).toHaveTextContent("Некој друг го измени ова во меѓувреме.");
      expect(screen.getByLabelText("Нова верзија")).toHaveTextContent("Нивни текст");
      expect(screen.getByLabelText("Белешка")).toHaveValue("Мој текст");
      expect(screen.getByLabelText("Наслов")).toHaveValue("Прашања за локал");
    });

    it("saves nothing more while the choice is open, and does not open another note over the typed text", async () => {
      global.fetch = vi.fn().mockResolvedValueOnce(stale);
      await typeAndGetConflict();

      fireEvent.change(screen.getByLabelText("Белешка"), { target: { value: "Мој текст, уште малку" } });
      fireEvent.click(screen.getByText("Идеи за декорација"));
      await new Promise((r) => setTimeout(r, 1100)); // past the autosave delay

      expect(global.fetch).toHaveBeenCalledTimes(1);
      expect(screen.getByLabelText("Белешка")).toHaveValue("Мој текст, уште малку");
      expect(screen.getByRole("alert")).toBeInTheDocument();
    });

    it("'Зачувај го мојот текст' saves on top of the new version", async () => {
      global.fetch = vi
        .fn()
        .mockResolvedValueOnce(stale)
        .mockResolvedValueOnce({ ok: true, status: 200, json: async () => ({ ...theirs, title: "Прашања за локал", content: "Мој текст", updated_at: "2026-01-05T09:01:00.000Z" }) });
      await typeAndGetConflict();

      fireEvent.click(screen.getByRole("button", { name: "Зачувај го мојот текст" }));

      await waitFor(() => expect(screen.queryByRole("alert")).not.toBeInTheDocument());
      expect(JSON.parse((global.fetch as ReturnType<typeof vi.fn>).mock.calls[1][1].body)).toEqual({
        title: "Прашања за локал",
        content: "Мој текст",
        updated_at: theirs.updated_at,
      });
      expect(screen.getByLabelText("Белешка")).toHaveValue("Мој текст");
    });

    it("'Земи ја новата верзија' loads their version into the editor without saving", async () => {
      global.fetch = vi.fn().mockResolvedValueOnce(stale);
      await typeAndGetConflict();

      fireEvent.click(screen.getByRole("button", { name: "Земи ја новата верзија" }));

      expect(screen.queryByRole("alert")).not.toBeInTheDocument();
      expect(screen.getByLabelText("Наслов")).toHaveValue("Прашања за локалот");
      expect(screen.getByLabelText("Белешка")).toHaveValue("Нивни текст");
      expect(global.fetch).toHaveBeenCalledTimes(1);
    });
  });

  describe("a save still on its way or waiting when the 409 arrives (the race)", () => {
    const theirs: Note = { ...notes[0], title: "Прашања за локалот", content: "Нивни текст", updated_at: "2026-01-05T09:00:00.000Z" };
    const stale = { ok: false, status: 409, json: async () => ({ error: "Некој друг го измени ова во меѓувреме.", current: theirs }) };
    const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

    /** A fetch whose first call answers only when `answer()` is called. */
    function slowFirstSave() {
      let answer!: () => void;
      const first = new Promise<typeof stale>((resolve) => (answer = () => resolve(stale)));
      const fetchMock = vi.fn().mockReturnValueOnce(first).mockResolvedValue({ ok: true, status: 200, json: async () => ({ ...theirs, updated_at: "2026-01-05T09:02:00.000Z" }) });
      global.fetch = fetchMock;
      return { fetchMock, answer };
    }

    async function openAndStartSaving() {
      render(<NotesClient coupleNames="Ана и Марко" initialNotes={notes} />);
      fireEvent.click(screen.getByText("Прашања за локал"));
      await waitFor(() => expect(screen.getByLabelText("Наслов")).toHaveValue("Прашања за локал"));
      fireEvent.change(screen.getByLabelText("Белешка"), { target: { value: "Мој текст" } });
      fireEvent.click(screen.getByRole("button", { name: "Зачувај" }));
      await waitFor(() => expect(global.fetch).toHaveBeenCalledTimes(1));
    }

    it("typing during the save arms an autosave; the 409 comes back; that autosave never goes out", async () => {
      const { fetchMock, answer } = slowFirstSave();
      await openAndStartSaving();

      // Typed while the first save is in flight: the debounce timer is armed.
      fireEvent.change(screen.getByLabelText("Белешка"), { target: { value: "Мој текст, продолжувам" } });
      answer();
      expect(await screen.findByRole("alert")).toHaveTextContent("Некој друг го измени ова во меѓувреме.");
      await pause(1100); // past the autosave delay

      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(screen.getByLabelText("Нова верзија")).toHaveTextContent("Нивни текст");
      expect(screen.getByLabelText("Белешка")).toHaveValue("Мој текст, продолжувам");
      expect(screen.getByText("Не е зачувано")).toBeInTheDocument();
    });

    it("an autosave already queued behind the save that gets the 409 is not sent either", async () => {
      const { fetchMock, answer } = slowFirstSave();
      await openAndStartSaving();

      fireEvent.change(screen.getByLabelText("Белешка"), { target: { value: "Мој текст, продолжувам" } });
      await pause(1100); // the timer fires: its save now waits in the queue behind the first one
      expect(fetchMock).toHaveBeenCalledTimes(1);
      answer();
      expect(await screen.findByRole("alert")).toBeInTheDocument();
      await pause(50);

      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(screen.getByLabelText("Белешка")).toHaveValue("Мој текст, продолжувам");
      expect(screen.getByText("Не е зачувано")).toBeInTheDocument();
    });

    it("only the person's choice saves: 'Зачувај го мојот текст' sends what is in the editor now, on their version", async () => {
      const { fetchMock, answer } = slowFirstSave();
      await openAndStartSaving();
      fireEvent.change(screen.getByLabelText("Белешка"), { target: { value: "Мој текст, продолжувам" } });
      answer();
      await screen.findByRole("alert");
      await pause(1100);
      expect(fetchMock).toHaveBeenCalledTimes(1);

      fireEvent.click(screen.getByRole("button", { name: "Зачувај го мојот текст" }));
      await waitFor(() => expect(screen.queryByRole("alert")).not.toBeInTheDocument());
      expect(fetchMock).toHaveBeenCalledTimes(2);
      expect(JSON.parse(fetchMock.mock.calls[1][1].body)).toEqual({ title: "Прашања за локал", content: "Мој текст, продолжувам", updated_at: theirs.updated_at });
    });

    it("'Земи ја новата верзија' after the race leaves nothing waiting to be saved", async () => {
      const { fetchMock, answer } = slowFirstSave();
      await openAndStartSaving();
      fireEvent.change(screen.getByLabelText("Белешка"), { target: { value: "Мој текст, продолжувам" } });
      answer();
      await screen.findByRole("alert");
      fireEvent.click(screen.getByRole("button", { name: "Земи ја новата верзија" }));
      await pause(1100);
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(screen.getByLabelText("Белешка")).toHaveValue("Нивни текст");
    });
  });

  describe("an emptied note is not deleted by itself", () => {
    it("saves it as an empty note, shows it as 'Празна белешка', and deletes only through the button that asks", async () => {
      const emptied = { ...notes[0], title: null, content: "", updated_at: "2026-01-07T10:00:00.000Z" };
      const fetchMock = vi.fn().mockResolvedValue({ ok: true, status: 200, json: async () => emptied });
      global.fetch = fetchMock;
      const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
      render(<NotesClient coupleNames="Ана и Марко" initialNotes={notes} />);
      fireEvent.click(screen.getByText("Прашања за локал"));
      await waitFor(() => expect(screen.getByLabelText("Наслов")).toHaveValue("Прашања за локал"));

      fireEvent.change(screen.getByLabelText("Наслов"), { target: { value: "" } });
      fireEvent.change(screen.getByLabelText("Белешка"), { target: { value: "" } });
      await new Promise((r) => setTimeout(r, 1100)); // the autosave

      expect(fetchMock).toHaveBeenCalledTimes(1);
      const [url, init] = fetchMock.mock.calls[0];
      expect(url).toBe("/api/couple/notes/n1");
      expect(init.method).toBe("PATCH");
      expect(JSON.parse(init.body)).toEqual({ title: null, content: "", updated_at: notes[0].updated_at });
      // Still in the list, and still counted.
      const row = screen.getByText("Празна белешка");
      expect(row).toHaveClass("is-empty");
      expect(screen.getByText("2")).toBeInTheDocument();

      // Deleting it is the button's job, and it asks.
      fireEvent.click(screen.getByRole("button", { name: "Избриши" }));
      expect(confirm).toHaveBeenCalledWith("Да се избрише белешката?");
      expect(fetchMock).toHaveBeenCalledTimes(1);
      confirm.mockReturnValue(true);
      fetchMock.mockResolvedValue({ ok: true, status: 200, json: async () => ({ ok: true }) });
      fireEvent.click(screen.getByRole("button", { name: "Избриши" }));
      await waitFor(() => expect(fetchMock).toHaveBeenCalledWith(expect.stringMatching(/^\/api\/couple\/notes\/n1\?updated_at=/), { method: "DELETE" }));
      await waitFor(() => expect(screen.queryByText("Празна белешка")).not.toBeInTheDocument());
      confirm.mockRestore();
    });

    it("a new note that never had any text is still not created", async () => {
      global.fetch = vi.fn();
      render(<NotesClient coupleNames="Ана и Марко" initialNotes={[]} />);
      fireEvent.change(screen.getByLabelText("Белешка"), { target: { value: "а" } });
      fireEvent.change(screen.getByLabelText("Белешка"), { target: { value: "" } });
      await new Promise((r) => setTimeout(r, 1100));
      expect(global.fetch).not.toHaveBeenCalled();
    });
  });

  describe("leaving the page with text that could not be saved over someone else's version", () => {
    const theirs: Note = { ...notes[0], content: "Нивни текст", updated_at: "2026-01-05T09:00:00.000Z" };
    const stale = { ok: false, status: 409, json: async () => ({ error: "Некој друг го измени ова во меѓувреме.", current: theirs }) };
    const KEY = "note-unsent:n1";
    const kept = () => JSON.parse(localStorage.getItem(KEY) ?? "null");

    async function open(list: Note[] = notes) {
      const view = render(<NotesClient coupleNames="Ана и Марко" initialNotes={list} />);
      fireEvent.click(screen.getByText("Прашања за локал"));
      await waitFor(() => expect(screen.getByLabelText("Наслов")).toHaveValue("Прашања за локал"));
      return view;
    }

    it("the last save on the way out gets a 409: nothing is overwritten and the text is kept on this device", async () => {
      localStorage.clear();
      const fetchMock = vi.fn().mockResolvedValue(stale);
      global.fetch = fetchMock;
      const { unmount } = await open();
      fireEvent.change(screen.getByLabelText("Белешка"), { target: { value: "Мој текст" } });
      unmount(); // before the autosave delay: the flush sends it now

      await waitFor(() => expect(kept()).toEqual({ title: "Прашања за локал", content: "Мој текст" }));
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(JSON.parse(fetchMock.mock.calls[0][1].body).updated_at).toBe(notes[0].updated_at);
    });

    it("leaving while the other person's version is showing keeps the text too, and sends nothing", async () => {
      localStorage.clear();
      const fetchMock = vi.fn().mockResolvedValue(stale);
      global.fetch = fetchMock;
      const { unmount } = await open();
      fireEvent.change(screen.getByLabelText("Белешка"), { target: { value: "Мој текст" } });
      fireEvent.click(screen.getByRole("button", { name: "Зачувај" }));
      await screen.findByRole("alert");
      fireEvent.change(screen.getByLabelText("Белешка"), { target: { value: "Мој текст, уште" } });
      unmount();

      await waitFor(() => expect(kept()).toEqual({ title: "Прашања за локал", content: "Мој текст, уште" }));
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it("offers it back when the note is opened again: 'Врати' puts it in the editor and saves it on the current version", async () => {
      localStorage.setItem(KEY, JSON.stringify({ title: "Прашања за локал", content: "Мој текст" }));
      const fetchMock = vi.fn().mockResolvedValue({ ok: true, status: 200, json: async () => ({ ...theirs, content: "Мој текст", updated_at: "2026-01-05T09:03:00.000Z" }) });
      global.fetch = fetchMock;
      await open([theirs, notes[1]]);

      expect(screen.getByRole("status")).toHaveTextContent("Имате незачуван текст од претходно.");
      // The note itself is shown as it is now, until the person chooses.
      expect(screen.getByLabelText("Белешка")).toHaveValue("Нивни текст");
      expect(fetchMock).not.toHaveBeenCalled();

      fireEvent.click(screen.getByRole("button", { name: "Врати" }));
      expect(screen.getByLabelText("Белешка")).toHaveValue("Мој текст");
      expect(screen.queryByText("Имате незачуван текст од претходно.")).not.toBeInTheDocument();
      expect(localStorage.getItem(KEY)).toBeNull();
      await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1), { timeout: 2000 });
      expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({ title: "Прашања за локал", content: "Мој текст", updated_at: theirs.updated_at });
    });

    it("'Отфрли' forgets it and changes nothing; other notes are not offered it", async () => {
      localStorage.setItem(KEY, JSON.stringify({ title: "Прашања за локал", content: "Мој текст" }));
      global.fetch = vi.fn();
      render(<NotesClient coupleNames="Ана и Марко" initialNotes={[theirs, notes[1]]} />);
      fireEvent.click(screen.getByText("Идеи за декорација"));
      await waitFor(() => expect(screen.getByLabelText("Наслов")).toHaveValue("Идеи за декорација"));
      expect(screen.queryByText("Имате незачуван текст од претходно.")).not.toBeInTheDocument();

      fireEvent.click(screen.getByText("Прашања за локал"));
      expect(await screen.findByText("Имате незачуван текст од претходно.")).toBeInTheDocument();
      fireEvent.click(screen.getByRole("button", { name: "Отфрли" }));
      expect(screen.queryByText("Имате незачуван текст од претходно.")).not.toBeInTheDocument();
      expect(localStorage.getItem(KEY)).toBeNull();
      expect(screen.getByLabelText("Белешка")).toHaveValue("Нивни текст");
      expect(global.fetch).not.toHaveBeenCalled();
    });

    it("is not offered when the note already says the same", async () => {
      localStorage.setItem(KEY, JSON.stringify({ title: "Прашања за локал", content: "Нивни текст" }));
      global.fetch = vi.fn();
      await open([theirs, notes[1]]);
      expect(screen.queryByText("Имате незачуван текст од претходно.")).not.toBeInTheDocument();
      expect(localStorage.getItem(KEY)).toBeNull();
    });
  });

  it("keeps the draft when a save fails instead of starting a new note over it", async () => {
    global.fetch = vi.fn().mockResolvedValue({ ok: false, status: 400, json: async () => ({ error: "Не успеа зачувувањето на белешката." }) });
    render(<NotesClient coupleNames="Ана и Марко" initialNotes={[]} />);

    fireEvent.change(screen.getByLabelText("Белешка"), { target: { value: "Важен текст" } });
    fireEvent.click(screen.getByRole("button", { name: "Зачувај и нова" }));

    expect(await screen.findByText("Не успеа зачувувањето на белешката.")).toBeInTheDocument();
    expect(screen.getByLabelText("Белешка")).toHaveValue("Важен текст");
  });

  it("updates the note it just created instead of creating a second one, sending the version each save returned", async () => {
    const created = { id: "n9", event_id: "e1", title: null, content: "Прво", created_at: "2026-01-06T10:00:00.000Z", updated_at: "2026-01-06T10:00:00.000Z" };
    global.fetch = vi
      .fn()
      .mockResolvedValueOnce({ ok: true, status: 200, json: async () => created })
      .mockResolvedValueOnce({ ok: true, status: 200, json: async () => ({ ...created, content: "Прво и второ", updated_at: "2026-01-06T10:01:00.000Z" }) });
    render(<NotesClient coupleNames="Ана и Марко" initialNotes={[]} />);

    fireEvent.change(screen.getByLabelText("Белешка"), { target: { value: "Прво" } });
    fireEvent.click(screen.getByRole("button", { name: "Зачувај" }));
    await waitFor(() => expect(global.fetch).toHaveBeenCalledTimes(1));
    fireEvent.change(screen.getByLabelText("Белешка"), { target: { value: "Прво и второ" } });
    fireEvent.click(screen.getByRole("button", { name: "Зачувај" }));

    await waitFor(() => expect(global.fetch).toHaveBeenCalledTimes(2));
    const [url, init] = (global.fetch as ReturnType<typeof vi.fn>).mock.calls[1];
    expect(url).toBe("/api/couple/notes/n9");
    expect(JSON.parse(init.body)).toEqual({ title: null, content: "Прво и второ", updated_at: "2026-01-06T10:00:00.000Z" });
  });
});
