import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MenuNumbersSend } from "@/components/couple/guests/MenuNumbersSend";

const numbers = { menus: [{ id: "m1", name: "Класично", count: 2 }], total: 2 };
const stateWith = (notDone: { id: string; full_name: string }[]) => ({
  current: numbers,
  notDone,
  allergyNotes: [],
  latest: null,
  changedSinceLatest: false,
});
const json = (body: unknown, ok = true) => Promise.resolve({ ok, json: () => Promise.resolve(body) } as Response);

afterEach(() => vi.restoreAllMocks());

describe("MenuNumbersSend", () => {
  it("re-reads the state after a failed send, still showing the error", async () => {
    let gets = 0;
    const fetchMock = vi.fn((_url: string, init?: RequestInit) => {
      if (init?.method === "POST") return json({ error: "Уште 1 гостин нема конечен одговор." }, false);
      gets += 1;
      return json(stateWith(gets === 1 ? [] : [{ id: "g1", full_name: "Ана Петрова" }]));
    });
    vi.stubGlobal("fetch", fetchMock);
    render(<MenuNumbersSend />);
    fireEvent.click(await screen.findByRole("button", { name: "Испрати бројки до салата" }));
    fireEvent.click(screen.getByRole("button", { name: "Потврди и испрати" }));
    const dialog = screen.getByRole("dialog", { name: "Бројки до салата" });
    expect(await within(dialog).findByRole("alert")).toHaveTextContent("Уште 1 гостин нема конечен одговор.");
    await waitFor(() => expect(gets).toBe(2));
    expect(await screen.findByText(/Ана Петрова/)).toBeInTheDocument();
    expect(screen.getByRole("alert")).toBeInTheDocument();
    // Bug fix: the confirm dialog stays open on a failed send. A guest going
    // "not done" while it's open now needs an estimate (0182): the empty
    // estimate field keeps the send disabled until it is filled in.
    expect(screen.getByRole("button", { name: "Потврди и испрати" })).toBeDisabled();
    // The error belongs to the window: it does not stay on the page after it.
    fireEvent.click(screen.getByRole("button", { name: "Откажи" }));
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("opens in its own window over the page, and closing it sends nothing", async () => {
    const fetchMock = vi.fn(() => json({ ...stateWith([{ id: "g1", full_name: "Ана Петрова" }]), prefill: { m1: 3 } }));
    vi.stubGlobal("fetch", fetchMock);
    render(<MenuNumbersSend />);
    const opener = await screen.findByRole("button", { name: "Испрати бројки до салата" });
    await userEvent.click(opener);
    const dialog = screen.getByRole("dialog", { name: "Бројки до салата" });
    expect(within(dialog).getByLabelText("Проценка: Класично")).toHaveValue(3);
    expect(within(dialog).getByText("Вкупно лица").nextElementSibling).toHaveTextContent("5 (од кои проценка: 3)");
    await userEvent.click(within(dialog).getByRole("button", { name: "Откажи" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(opener).toHaveFocus();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it.each([
    [true, true],
    [false, false],
    [undefined, false],
  ])("coupleReminder %s: reminder banner shown = %s when nothing was sent", async (coupleReminder, shown) => {
    vi.stubGlobal("fetch", vi.fn(() => json({ ...stateWith([]), stage: "couple_reminder", coupleReminder })));
    render(<MenuNumbersSend />);
    await screen.findByRole("button", { name: "Испрати бројки до салата" });
    const banner = screen.queryByText("Испратете ги бројките до салата");
    expect(Boolean(banner)).toBe(shown);
  });

  it("no banner once numbers were sent, whatever the stage", async () => {
    const latest = { id: "s1", sentAt: "2026-10-05T09:05:00Z", sentBy: "x", numbers, seenAt: null, seenBy: null, source: "couple", unanswered: null };
    vi.stubGlobal("fetch", vi.fn(() => json({ ...stateWith([]), latest, stage: "couple_reminder", coupleReminder: true })));
    render(<MenuNumbersSend />);
    await screen.findByText(/Испратено /);
    expect(screen.queryByText("Испратете ги бројките до салата")).toBeNull();
  });
});
