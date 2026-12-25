import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor, within } from "@testing-library/react";
import { BudgetClient } from "@/components/couple/BudgetClient";
import { ReadOnlyProvider } from "@/components/shared/ReadOnlyContext";

const payment = { id: "p1", item_id: "b1", amount: 1000, paid_on: "2026-03-05", paid_by: "Ана", note: "Капаро", created_at: "2026-03-05T10:00:00Z", updated_at: "2026-03-05T10:00:00.5+00:00" };

const baseItem = {
  id: "b1",
  event_id: "e1",
  category: "catering",
  custom_label: null,
  name: "Restaurant X",
  estimated_amount: 5000,
  paid_amount: 1000,
  notes: null,
  created_at: "2026-01-01",
  updated_at: "2026-01-01T10:00:00.123456+00:00",
  payments: [payment],
};

const baseSummary = {
  venue: { estimated_amount: 9000, paid_amount: 2000 },
  items: [baseItem],
  totalEstimated: 14000,
  totalPaid: 3000,
  remaining: 11000,
};

function expandCategory(label: string) {
  fireEvent.click(screen.getByRole("button", { name: new RegExp(label, "i") }));
}

function openPayments() {
  expandCategory("кетеринг");
  fireEvent.click(screen.getByRole("button", { name: "Плаќања за Restaurant X" }));
  return screen.getByRole("group", { name: "Плаќања за Restaurant X" });
}

function jsonBody(call: unknown[]): Record<string, unknown> {
  return JSON.parse((call[1] as { body: string }).body);
}

let confirmSpy: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  confirmSpy = vi.spyOn(window, "confirm").mockReturnValue(true);
});
afterEach(() => {
  confirmSpy.mockRestore();
});

describe("BudgetClient", () => {
  it("renders the venue line and stat cards, and expanding a category reveals its items", () => {
    render(<BudgetClient initialSummary={baseSummary} />);

    expect(screen.getByText("Локал")).toBeInTheDocument();
    expect(screen.getByText("Фиксно")).toBeInTheDocument();
    expect(screen.getByText("14.000 ден")).toBeInTheDocument();
    expect(screen.getByText("3.000 ден")).toBeInTheDocument();
    expect(screen.getByText("11.000 ден")).toBeInTheDocument();
    expect(screen.getByText("21%")).toBeInTheDocument();
    expect(screen.getByText("79%")).toBeInTheDocument();

    expect(screen.queryByText("Restaurant X")).not.toBeInTheDocument();
    expandCategory("кетеринг");
    expect(screen.getByText("Restaurant X")).toBeInTheDocument();
  });

  it("an item shows what is paid of the planned amount, and what is left", () => {
    render(
      <BudgetClient
        initialSummary={{
          ...baseSummary,
          items: [
            baseItem,
            { ...baseItem, id: "b2", name: "Торта", estimated_amount: 3000, paid_amount: 3500, payments: [] },
            { ...baseItem, id: "b3", name: "Свеќи", estimated_amount: null, paid_amount: 0, payments: [] },
          ],
        }}
      />,
    );
    expandCategory("кетеринг");
    const amounts = Array.from(document.querySelectorAll(".bg-item .bg-item-amount")).map((el) => el.textContent);
    expect(amounts).toEqual([
      "Платено 1.000\u00a0ден од 5.000\u00a0денПреостанато 4.000\u00a0ден",
      "Платено 3.500\u00a0ден од 3.000\u00a0денПреплатено за 500\u00a0ден",
      "Платено 0\u00a0ден од -",
    ]);
  });

  it("a category says what is paid of the planned amount in the same words as the venue and the items", () => {
    render(<BudgetClient initialSummary={baseSummary} />);
    const amounts = Array.from(document.querySelectorAll(".bg-row .bg-item-amount")).map((el) => el.textContent);
    expect(amounts).toEqual(["2.000\u00a0ден од 9.000\u00a0ден", "1.000\u00a0ден од 5.000\u00a0ден"]);
  });

  it("adds a new item via the form", async () => {
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ ...baseItem, id: "b2", category: "flowers_decor", name: "Florist Y", estimated_amount: 800, paid_amount: 0, payments: [], created_at: "2026-01-02" }),
    });
    render(<BudgetClient initialSummary={baseSummary} />);

    // Folded while there are items already (phone: keeps the list on screen).
    fireEvent.click(screen.getByRole("button", { name: "Прикажи ја формата за нова ставка" }));
    fireEvent.change(screen.getByLabelText("Име на ставка"), { target: { value: "Florist Y" } });
    fireEvent.change(screen.getByLabelText("Проценет износ"), { target: { value: "800" } });
    fireEvent.click(screen.getByRole("button", { name: /додади ставка/i }));

    await waitFor(() => expect(screen.getByText("Florist Y")).toBeInTheDocument());
    expect(global.fetch).toHaveBeenCalledWith("/api/couple/budget", expect.objectContaining({ method: "POST" }));
  });

  it("sends the category that was picked for a new item", async () => {
    global.fetch = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ ...baseItem, id: "b2", category: "flowers_decor", name: "Florist Y", estimated_amount: null, paid_amount: 0, payments: [] }) });
    render(<BudgetClient initialSummary={baseSummary} />);
    fireEvent.click(screen.getByRole("button", { name: "Прикажи ја формата за нова ставка" }));
    fireEvent.change(screen.getByLabelText("Име на ставка"), { target: { value: "Florist Y" } });
    fireEvent.change(screen.getByLabelText("Категорија"), { target: { value: "flowers_decor" } });
    fireEvent.click(screen.getByRole("button", { name: /додади ставка/i }));
    await waitFor(() => expect(global.fetch).toHaveBeenCalled());
    expect(jsonBody(vi.mocked(global.fetch).mock.calls[0])).toMatchObject({ category: "flowers_decor", name: "Florist Y" });
  });

  it("edits an existing item: sends its own fields and the version it loaded, never a paid amount", async () => {
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ ...baseItem, name: "Restaurant X (confirmed)", updated_at: "2026-01-02T10:00:00+00:00" }),
    });
    render(<BudgetClient initialSummary={baseSummary} />);
    expandCategory("кетеринг");

    fireEvent.click(screen.getByRole("button", { name: /измени restaurant x/i }));
    // What is paid is the item's payments now, not a field of the item.
    expect(screen.queryByLabelText("Платено досега")).not.toBeInTheDocument();
    fireEvent.change(screen.getByDisplayValue("Restaurant X"), { target: { value: "Restaurant X (confirmed)" } });
    fireEvent.click(screen.getByRole("button", { name: /зачувај/i }));

    await waitFor(() => expect(screen.getByText("Restaurant X (confirmed)")).toBeInTheDocument());
    expect(global.fetch).toHaveBeenCalledWith("/api/couple/budget/b1", expect.objectContaining({ method: "PATCH" }));
    expect(jsonBody(vi.mocked(global.fetch).mock.calls[0])).toEqual({
      category: "catering",
      custom_label: null,
      name: "Restaurant X (confirmed)",
      estimated_amount: 5000,
      notes: null,
      updated_at: "2026-01-01T10:00:00.123456+00:00",
    });
  });

  it("a save over someone else's change is refused: shows the message and their version, keeps what was typed, and the next save applies it", async () => {
    const theirs = { ...baseItem, name: "Restaurant X (нивно)", estimated_amount: 7000, notes: "Нов договор", updated_at: "2026-01-03T09:00:00+00:00" };
    global.fetch = vi
      .fn()
      .mockResolvedValueOnce({ ok: false, status: 409, json: async () => ({ error: "Некој друг го измени ова во меѓувреме.", current: theirs }) })
      .mockResolvedValueOnce({ ok: true, status: 200, json: async () => ({ ...theirs, name: "Restaurant X (мое)", updated_at: "2026-01-03T09:05:00+00:00" }) });
    render(<BudgetClient initialSummary={baseSummary} />);
    expandCategory("кетеринг");

    fireEvent.click(screen.getByRole("button", { name: /измени restaurant x/i }));
    fireEvent.change(screen.getByLabelText("Назив на ставката"), { target: { value: "Restaurant X (мое)" } });
    fireEvent.click(screen.getByRole("button", { name: "Зачувај" }));

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Некој друг го измени ова во меѓувреме.");
    expect(alert).toHaveTextContent("Сега е: „Restaurant X (нивно)“ · проценето 7.000 ден · Нов договор");
    // The form is still open with the person's own text.
    expect(screen.getByLabelText("Назив на ставката")).toHaveValue("Restaurant X (мое)");
    // Their version is already what the page counts with: 9.000 + 7.000.
    expect(screen.getByText("16.000 ден")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Зачувај" }));
    await waitFor(() => expect(screen.getByText("Restaurant X (мое)")).toBeInTheDocument());
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    // The second save goes out from their version, so it is no longer stale.
    expect(jsonBody(vi.mocked(global.fetch).mock.calls[1])).toMatchObject({ name: "Restaurant X (мое)", updated_at: "2026-01-03T09:00:00+00:00" });
  });

  it("after a refused save, „Откажи“ leaves the other person's version in the list", async () => {
    const theirs = { ...baseItem, name: "Restaurant X (нивно)", updated_at: "2026-01-03T09:00:00+00:00" };
    global.fetch = vi.fn().mockResolvedValue({ ok: false, status: 409, json: async () => ({ error: "Некој друг го измени ова во меѓувреме.", current: theirs }) });
    render(<BudgetClient initialSummary={baseSummary} />);
    expandCategory("кетеринг");
    fireEvent.click(screen.getByRole("button", { name: /измени restaurant x/i }));
    fireEvent.change(screen.getByLabelText("Назив на ставката"), { target: { value: "мое" } });
    fireEvent.click(screen.getByRole("button", { name: "Зачувај" }));
    await screen.findByRole("alert");

    fireEvent.click(screen.getByRole("button", { name: "Откажи" }));
    expect(screen.getByText("Restaurant X (нивно)")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("shows a failed edit next to the item (the add form may be folded)", async () => {
    global.fetch = vi.fn().mockResolvedValue({ ok: false, status: 400, json: async () => ({ error: "Ставката повеќе не постои." }) });
    render(<BudgetClient initialSummary={baseSummary} />);
    expandCategory("кетеринг");
    fireEvent.click(screen.getByRole("button", { name: /измени restaurant x/i }));
    fireEvent.click(screen.getByRole("button", { name: "Зачувај" }));
    expect(await screen.findByText("Ставката повеќе не постои.")).toBeInTheDocument();
  });

  it("deleting an item asks first, and says its payments go too", async () => {
    global.fetch = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ ok: true }) });
    render(<BudgetClient initialSummary={baseSummary} />);
    expandCategory("кетеринг");

    confirmSpy.mockReturnValueOnce(false);
    fireEvent.click(screen.getByRole("button", { name: /избриши restaurant x/i }));
    expect(confirmSpy).toHaveBeenCalledWith("Да се избрише „Restaurant X“? Плаќањата за неа исто така се бришат.");
    expect(global.fetch).not.toHaveBeenCalled();
    expect(screen.getByText("Restaurant X")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /избриши restaurant x/i }));
    await waitFor(() => expect(screen.queryByText("Restaurant X")).not.toBeInTheDocument());
    expect(global.fetch).toHaveBeenCalledWith("/api/couple/budget/b1", { method: "DELETE" });
    // Only the venue's line is left in the totals.
    expect(screen.getByText("9.000 ден")).toBeInTheDocument();
  });

  it("shows an empty message when there is no venue line and no items", () => {
    render(
      <BudgetClient
        initialSummary={{ venue: { estimated_amount: null, paid_amount: null }, items: [], totalEstimated: 0, totalPaid: 0, remaining: 0 }}
      />,
    );
    expect(screen.getByText("Сè уште нема додадени ставки.")).toBeInTheDocument();
  });

  it("adds a suggested item with one click, which removes it from the suggestion list and reveals it under its category", async () => {
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ ...baseItem, id: "b3", name: "Торта", estimated_amount: null, paid_amount: 0, payments: [], created_at: "2026-01-03" }),
    });
    render(<BudgetClient initialSummary={baseSummary} />);

    // With items already in the budget the suggestions start folded.
    const toggle = screen.getByRole("button", { name: /Предложени ставки/ });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByText("Торта")).not.toBeInTheDocument();
    fireEvent.click(toggle);
    expect(screen.getByText("Торта")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /додади торта/i }));

    await waitFor(() => expect(screen.queryByRole("button", { name: /додади торта/i })).not.toBeInTheDocument());
    expect(global.fetch).toHaveBeenCalledWith(
      "/api/couple/budget",
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({
          category: "catering",
          custom_label: null,
          name: "Торта",
          estimated_amount: null,
          paid_amount: 0,
          paid_by: null,
          payment_date: null,
          notes: null,
        }),
      }),
    );
    // The category auto-expands once the suggestion is added, so the new item is visible immediately.
    expect(screen.getByText("Торта", { selector: ".bg-item-name" })).toBeInTheDocument();
  });
});

describe("BudgetClient payments (0201)", () => {
  it("lists an item's payments - day, amount, who - behind its „Плаќања“ button", () => {
    render(<BudgetClient initialSummary={baseSummary} />);
    expandCategory("кетеринг");
    const toggle = screen.getByRole("button", { name: "Плаќања за Restaurant X" });
    expect(toggle).toHaveTextContent("Плаќања (1)");
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByText("05.03.2026")).not.toBeInTheDocument();

    fireEvent.click(toggle);
    const list = screen.getByRole("group", { name: "Плаќања за Restaurant X" });
    expect(within(list).getByText("05.03.2026")).toBeInTheDocument();
    expect(within(list).getByText("1.000 ден")).toBeInTheDocument();
    expect(within(list).getByText("Ана · Капаро")).toBeInTheDocument();
  });

  it("says so when nothing was paid yet, and marks a payment without a date", () => {
    render(
      <BudgetClient
        initialSummary={{ ...baseSummary, items: [{ ...baseItem, payments: [{ ...payment, paid_on: null, paid_by: null, note: null }] }, { ...baseItem, id: "b2", name: "Торта", paid_amount: 0, payments: [] }] }}
      />,
    );
    expect(within(openPayments()).getByText("без датум")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Плаќања за Торта" }));
    expect(within(screen.getByRole("group", { name: "Плаќања за Торта" })).getByText("Сè уште нема плаќања.")).toBeInTheDocument();
  });

  it("adds a payment: the item's paid amount and the page totals follow", async () => {
    const second = { id: "p2", item_id: "b1", amount: 2500, paid_on: "2026-04-10", paid_by: "Марко", note: null, created_at: "2026-04-10T10:00:00Z" };
    global.fetch = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ ...baseItem, paid_amount: 3500, payments: [payment, second] }) });
    render(<BudgetClient initialSummary={baseSummary} />);
    const list = openPayments();

    fireEvent.click(within(list).getByRole("button", { name: "Додади плаќање" }));
    fireEvent.change(within(list).getByLabelText("Износ на плаќањето"), { target: { value: "2500" } });
    fireEvent.change(within(list).getByLabelText("Датум на плаќањето"), { target: { value: "2026-04-10" } });
    fireEvent.change(within(list).getByLabelText("Кој платил"), { target: { value: "Марко" } });
    fireEvent.click(within(list).getByRole("button", { name: "Додади плаќање" }));

    await waitFor(() => expect(within(list).getByText("10.04.2026")).toBeInTheDocument());
    expect(global.fetch).toHaveBeenCalledWith("/api/couple/budget/b1/payments", expect.objectContaining({ method: "POST" }));
    expect(jsonBody(vi.mocked(global.fetch).mock.calls[0])).toEqual({ amount: 2500, paid_on: "2026-04-10", paid_by: "Марко", note: null });
    expect(document.querySelector(".bg-item .bg-item-amount")).toHaveTextContent("Платено 3.500 ден од 5.000 денПреостанато 1.500 ден");
    expect(screen.getByRole("button", { name: "Плаќања за Restaurant X" })).toHaveTextContent("Плаќања (2)");
    // Page totals: venue 2.000 + 3.500 paid of 14.000.
    expect(screen.getByText("5.500 ден")).toBeInTheDocument();
    expect(screen.getByText("8.500 ден")).toBeInTheDocument();
    // The form closes after a save.
    expect(within(list).queryByLabelText("Износ на плаќањето")).not.toBeInTheDocument();
  });

  it("a new payment starts on today's date (Skopje)", () => {
    vi.useFakeTimers({ now: new Date("2026-06-14T22:30:00Z"), toFake: ["Date"] });
    try {
      render(<BudgetClient initialSummary={baseSummary} />);
      const list = openPayments();
      fireEvent.click(within(list).getByRole("button", { name: "Додади плаќање" }));
      // 22:30 UTC is already the 15th in Skopje.
      expect(within(list).getByLabelText("Датум на плаќањето")).toHaveValue("2026-06-15");
    } finally {
      vi.useRealTimers();
    }
  });

  it("edits a payment in place", async () => {
    global.fetch = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ ...baseItem, paid_amount: 1200, payments: [{ ...payment, amount: 1200, paid_by: "Марко" }] }) });
    render(<BudgetClient initialSummary={baseSummary} />);
    const list = openPayments();

    fireEvent.click(within(list).getByRole("button", { name: "Измени плаќање од 05.03.2026, 1.000\u00a0ден" }));
    expect(within(list).getByLabelText("Износ на плаќањето")).toHaveValue(1000);
    expect(within(list).getByLabelText("Датум на плаќањето")).toHaveValue("2026-03-05");
    expect(within(list).getByLabelText("Кој платил")).toHaveValue("Ана");
    expect(within(list).getByLabelText("Белешка за плаќањето")).toHaveValue("Капаро");
    fireEvent.change(within(list).getByLabelText("Износ на плаќањето"), { target: { value: "1200" } });
    fireEvent.change(within(list).getByLabelText("Кој платил"), { target: { value: "Марко" } });
    fireEvent.click(within(list).getByRole("button", { name: "Зачувај плаќање" }));

    await waitFor(() => expect(within(list).getByText("1.200 ден")).toBeInTheDocument());
    expect(global.fetch).toHaveBeenCalledWith("/api/couple/budget/b1/payments/p1", expect.objectContaining({ method: "PATCH" }));
    expect(jsonBody(vi.mocked(global.fetch).mock.calls[0])).toEqual({ amount: 1200, paid_on: "2026-03-05", paid_by: "Марко", note: "Капаро", updated_at: "2026-03-05T10:00:00.5+00:00" });
  });

  it("a payment saved over someone else's change is refused: shows their version, keeps what was typed, and the next save applies it", async () => {
    const theirsPayment = { ...payment, amount: 1500, paid_by: "Тие", updated_at: "2026-03-06T09:00:00+00:00" };
    const theirs = { ...baseItem, paid_amount: 1500, payments: [theirsPayment] };
    global.fetch = vi
      .fn()
      .mockResolvedValueOnce({ ok: false, status: 409, json: async () => ({ error: "Некој друг го измени ова во меѓувреме.", current: theirs }) })
      .mockResolvedValueOnce({ ok: true, status: 200, json: async () => ({ ...theirs, paid_amount: 1200, payments: [{ ...theirsPayment, amount: 1200, updated_at: "2026-03-06T09:05:00+00:00" }] }) });
    render(<BudgetClient initialSummary={baseSummary} />);
    const list = openPayments();

    fireEvent.click(within(list).getByRole("button", { name: "Измени плаќање од 05.03.2026, 1.000\u00a0ден" }));
    fireEvent.change(within(list).getByLabelText("Износ на плаќањето"), { target: { value: "1200" } });
    fireEvent.click(within(list).getByRole("button", { name: "Зачувај плаќање" }));

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Некој друг го измени ова во меѓувреме.");
    expect(alert).toHaveTextContent("Сега е: 1.500 ден · Тие");
    expect(within(list).getByLabelText("Износ на плаќањето")).toHaveValue(1200);

    fireEvent.click(within(list).getByRole("button", { name: "Зачувај плаќање" }));
    await waitFor(() => expect(screen.queryByRole("alert")).not.toBeInTheDocument());
    expect(jsonBody(vi.mocked(global.fetch).mock.calls[1])).toMatchObject({ amount: 1200, updated_at: "2026-03-06T09:00:00+00:00" });
  });

  it("deleting a payment asks first", async () => {
    global.fetch = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ ...baseItem, paid_amount: 0, payments: [] }) });
    render(<BudgetClient initialSummary={baseSummary} />);
    const list = openPayments();

    confirmSpy.mockReturnValueOnce(false);
    fireEvent.click(within(list).getByRole("button", { name: "Избриши плаќање од 05.03.2026, 1.000\u00a0ден" }));
    expect(confirmSpy).toHaveBeenCalledWith("Да се избрише плаќањето од 1.000\u00a0ден?");
    expect(global.fetch).not.toHaveBeenCalled();
    expect(within(list).getByText("05.03.2026")).toBeInTheDocument();

    fireEvent.click(within(list).getByRole("button", { name: "Избриши плаќање од 05.03.2026, 1.000\u00a0ден" }));
    await waitFor(() => expect(within(list).getByText("Сè уште нема плаќања.")).toBeInTheDocument());
    expect(global.fetch).toHaveBeenCalledWith("/api/couple/budget/b1/payments/p1", { method: "DELETE" });
    expect(document.querySelector(".bg-item .bg-item-amount")).toHaveTextContent("Платено 0 ден од 5.000 ден");
  });

  it("keeps the payment form open with what was typed when the save fails", async () => {
    global.fetch = vi.fn().mockResolvedValue({ ok: false, status: 400, json: async () => ({ error: "Внесете износ поголем од 0." }) });
    render(<BudgetClient initialSummary={baseSummary} />);
    const list = openPayments();
    fireEvent.click(within(list).getByRole("button", { name: "Додади плаќање" }));
    fireEvent.change(within(list).getByLabelText("Износ на плаќањето"), { target: { value: "700" } });
    fireEvent.submit(within(list).getByLabelText("Износ на плаќањето").closest("form")!);

    expect(await screen.findByText("Внесете износ поголем од 0.")).toBeInTheDocument();
    expect(within(list).getByLabelText("Износ на плаќањето")).toHaveValue(700);
  });

  it("after the event (read-only): the payments can be read, nothing can be added, changed or deleted", () => {
    render(
      <ReadOnlyProvider value={true}>
        <BudgetClient initialSummary={baseSummary} />
      </ReadOnlyProvider>,
    );
    const list = openPayments();
    expect(within(list).getByText("05.03.2026")).toBeInTheDocument();
    expect(within(list).queryByRole("button")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /измени restaurant x/i })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /избриши restaurant x/i })).not.toBeInTheDocument();
  });

  it("without the budget in the package: an item and a payment can still be deleted, nothing is added or changed", () => {
    render(
      <ReadOnlyProvider value="deletable">
        <BudgetClient initialSummary={baseSummary} />
      </ReadOnlyProvider>,
    );
    const list = openPayments();
    expect(within(list).getAllByRole("button").map((b) => b.getAttribute("aria-label") ?? b.textContent)).toEqual(["Избриши плаќање од 05.03.2026, 1.000\u00a0ден"]);
    expect(screen.getByRole("button", { name: "Избриши Restaurant X" })).toBeEnabled();
    expect(screen.queryByRole("button", { name: "Измени Restaurant X" })).not.toBeInTheDocument();
  });
});
