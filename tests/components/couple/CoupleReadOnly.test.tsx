import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import type { ReactElement } from "react";

vi.mock("next/font/google", () => {
  const font = () => ({ className: "font", style: { fontFamily: "serif" } });
  return {
    Great_Vibes: font, Cormorant_Garamond: font, Marck_Script: font, Playfair_Display: font,
    EB_Garamond: font, Manrope: font, Amatic_SC: font, Caveat: font,
  };
});
vi.mock("@/lib/supabase/client", () => ({ createBrowserSupabaseClient: vi.fn() }));

import { ReadOnlyProvider } from "@/components/shared/ReadOnlyContext";
import { NotesClient } from "@/components/couple/NotesClient";
import { ChecklistClient } from "@/components/couple/ChecklistClient";
import { InvitationClient } from "@/components/couple/InvitationClient";
import { OrganizersPanel } from "@/components/couple/OrganizersPanel";
import { GuestCountInlineEdit } from "@/components/couple/GuestCountInlineEdit";

// T1.2: after the event the couple's forms offer nothing the API would refuse.
const readOnly = (ui: ReactElement) => render(<ReadOnlyProvider value={true}>{ui}</ReadOnlyProvider>);

const note = { id: "n1", event_id: "e1", title: "Прашања", content: "Дали има паркинг?", created_at: "2026-01-01T10:00:00.000Z", updated_at: "2026-01-01T10:00:00.000Z" };
const task = { id: "c1", event_id: "e1", title: "Торта", due_date: null, is_done: false, sort_order: 0, updated_at: "2026-01-01T10:00:00.000Z", subtasks: [] };
const invitation = { event_id: "e1", template_id: "elegant-gold", message: null, font_id: null, palette_id: null, photo_path: "e1-1.webp", public_slug: "abc", updated_at: "2026-01-01T10:00:00.000Z" };

beforeEach(() => {
  vi.unstubAllGlobals();
  vi.stubGlobal("fetch", vi.fn());
});

describe("the couple's forms after the event", () => {
  it("a note opens for reading only", async () => {
    readOnly(<NotesClient initialNotes={[note]} />);
    expect(screen.queryByRole("button", { name: /Нова белешка/ })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Прашања/ }));
    await waitFor(() => expect(screen.getByLabelText("Белешка")).toHaveValue("Дали има паркинг?"));
    expect(screen.getByLabelText("Белешка")).toHaveAttribute("readonly");
    for (const name of ["Избриши", "Зачувај", "Зачувај и нова"]) expect(screen.queryByRole("button", { name })).not.toBeInTheDocument();
  });

  it("a task has no actions and cannot be ticked", () => {
    readOnly(<ChecklistClient initialItems={[task] as never} initialStats={{ total: 1, done: 0, open: 1 } as never} />);
    expect(screen.getByRole("checkbox", { name: "Торта" })).toBeDisabled();
    for (const name of ["Измени Торта", "Избриши Торта", "Додај подзадача за Торта"]) expect(screen.queryByRole("button", { name })).not.toBeInTheDocument();
  });

  it("the invitation keeps its link, without a save or a photo change", () => {
    readOnly(<InvitationClient initialInvitation={invitation} coupleNames="Ана и Марко" eventDate="2026-06-15" />);
    expect(screen.getByRole("button", { name: "Копирај линк" })).toBeEnabled();
    expect(screen.queryByRole("button", { name: "Зачувај промени" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Избриши слика" })).toBeDisabled();
    expect(screen.getByRole("textbox", { name: /Порака/ })).toBeDisabled();
  });

  it("no one new is added as organizer, own details stay editable", () => {
    const row = { id: "o1", username: "ana", full_name: "Ана", email: "ana@example.mk", phone: null, party: null };
    readOnly(<OrganizersPanel initial={[row] as never} eventType="wedding" me={{ id: "o1", fullName: "Ана", email: "ana@example.mk", phone: "" }} />);
    expect(screen.queryByRole("button", { name: "Додади организатор" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Зачувај ги податоците" })).toBeEnabled();
  });

  it("says there are no organizers instead of an empty box", () => {
    readOnly(<OrganizersPanel initial={[]} eventType="wedding" />);
    expect(screen.getByText("Нема додадени организатори.")).toBeInTheDocument();
  });

  it("the guest estimate is plain text", () => {
    readOnly(<GuestCountInlineEdit initialValue={120} />);
    expect(screen.getByText("Проценка: 120")).toBeInTheDocument();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });
});

// A downgrade never hides data, and the API still deletes it (lib/api/handler.ts): only adding and changing is off.
describe("the couple's forms in a section the package does not include", () => {
  const locked = (ui: ReactElement) => render(<ReadOnlyProvider value="deletable">{ui}</ReadOnlyProvider>);

  it("a note is read and can be deleted", async () => {
    vi.stubGlobal("confirm", vi.fn(() => true));
    const fetchMock = vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ ok: true }) }));
    vi.stubGlobal("fetch", fetchMock);
    locked(<NotesClient initialNotes={[note]} />);
    fireEvent.click(screen.getByRole("button", { name: /Прашања/ }));
    await waitFor(() => expect(screen.getByLabelText("Белешка")).toHaveAttribute("readonly"));
    for (const name of ["Зачувај", "Зачувај и нова"]) expect(screen.queryByRole("button", { name })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Избриши" }));
    await waitFor(() => expect(screen.queryByText("Прашања")).not.toBeInTheDocument());
    expect(fetchMock).toHaveBeenCalledWith(`/api/couple/notes/n1?updated_at=${encodeURIComponent(note.updated_at)}`, { method: "DELETE" });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("a task and its subtask can be deleted, not changed", () => {
    const subtask = { id: "s1", item_id: "c1", title: "Дегустација", is_done: false, sort_order: 0, updated_at: "2026-01-01T10:00:00.000Z" };
    locked(<ChecklistClient initialItems={[{ ...task, subtasks: [subtask] }] as never} initialStats={{ total: 1, done: 0, open: 1 } as never} />);
    fireEvent.click(screen.getByRole("button", { name: "Подзадачи за Торта" }));
    for (const name of ["Избриши Торта", "Избриши Дегустација"]) expect(screen.getByRole("button", { name })).toBeEnabled();
    for (const name of ["Измени Торта", "Измени Дегустација", "Додај подзадача за Торта", "Додај"]) expect(screen.queryByRole("button", { name })).not.toBeInTheDocument();
    for (const name of ["Торта", "Дегустација"]) expect(screen.getByRole("checkbox", { name })).toBeDisabled();
  });

  it("the invitation's photo can be deleted, the design and the message cannot be changed", () => {
    locked(<InvitationClient initialInvitation={invitation} coupleNames="Ана и Марко" eventDate="2027-06-15" />);
    expect(screen.getByRole("button", { name: "Избриши слика" })).toBeEnabled();
    expect(screen.getByRole("textbox", { name: /Порака/ })).toBeDisabled();
    expect(screen.getByLabelText("Фотографија (опционално)")).toBeDisabled();
    for (const button of document.querySelectorAll(".inv-designs button, .inv-opts button")) expect(button).toBeDisabled();
    expect(screen.queryByRole("button", { name: "Зачувај промени" })).not.toBeInTheDocument();
  });
});

describe("the checklist's error", () => {
  it("shows when deleting fails, with the add form folded", async () => {
    vi.stubGlobal("confirm", vi.fn(() => true));
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: false, status: 500, json: async () => ({ error: "Не успеа бришењето на задачата." }) })));
    render(<ChecklistClient initialItems={[task] as never} initialStats={{ total: 1, done: 0, open: 1 } as never} />);
    fireEvent.click(screen.getByRole("button", { name: "Избриши Торта" }));
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Не успеа бришењето на задачата.");
    expect(alert.closest(".ck-add")).toBeNull();
  });
});

describe("deleting a note someone else changed", () => {
  it("sends the loaded version; a refusal shows their text and deletes nothing", async () => {
    vi.stubGlobal("confirm", vi.fn(() => true));
    const theirs = { ...note, content: "Паркингот е потврден.", updated_at: "2026-01-05T10:00:00.000Z" };
    const fetchMock = vi.fn(async () => ({ ok: false, status: 409, json: async () => ({ error: "x", current: theirs }) }));
    vi.stubGlobal("fetch", fetchMock);
    render(<NotesClient initialNotes={[note]} />);
    fireEvent.click(screen.getByRole("button", { name: /Прашања/ }));
    fireEvent.click(await screen.findByRole("button", { name: "Избриши" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Паркингот е потврден.");
    expect(fetchMock).toHaveBeenCalledWith(`/api/couple/notes/n1?updated_at=${encodeURIComponent(note.updated_at)}`, { method: "DELETE" });
    expect(screen.getByText("зачувана белешка")).toBeInTheDocument();
  });
});

describe("the invitation photo", () => {
  it("is taken off with Избриши слика", async () => {
    vi.stubGlobal("confirm", vi.fn(() => true));
    const fetchMock = vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ photo_path: null }) }));
    vi.stubGlobal("fetch", fetchMock);
    render(<InvitationClient initialInvitation={invitation} coupleNames="Ана и Марко" eventDate="2027-06-15" />);
    fireEvent.click(screen.getByRole("button", { name: "Избриши слика" }));
    await waitFor(() => expect(screen.queryByText(/Фотографијата е прикачена/)).not.toBeInTheDocument());
    expect(fetchMock).toHaveBeenCalledWith("/api/couple/invitation/photo", { method: "DELETE" });
  });

  it("cannot be picked when the package has no invitation photo", () => {
    render(<InvitationClient initialInvitation={{ ...invitation, photo_path: null }} coupleNames="Ана и Марко" eventDate="2027-06-15" photoEnabled={false} />);
    expect(screen.queryByLabelText("Фотографија (опционално)")).not.toBeInTheDocument();
    expect(screen.getByText("Не е вклучено во вашиот пакет.")).toBeInTheDocument();
  });
});
