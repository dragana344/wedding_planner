import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { GuestCountInlineEdit, ESTIMATE_INVALID_ERROR } from "@/components/couple/GuestCountInlineEdit";

function mockFetch(ok = true, body: unknown = { ok: true }) {
  global.fetch = vi.fn().mockResolvedValue({ ok, json: async () => body });
}

afterEach(() => {
  vi.restoreAllMocks();
});

function openEditor() {
  fireEvent.click(screen.getByRole("button", { name: "Промени проценка на гости" }));
  return screen.getByLabelText("Проценка на бројот на гости");
}

describe("GuestCountInlineEdit", () => {
  it("shows an 'add' prompt when there's no estimate yet, and the estimate otherwise", () => {
    render(<GuestCountInlineEdit initialValue={null} />);
    expect(screen.getByText("Додајте проценка на гости")).toBeInTheDocument();
    const { unmount } = render(<GuestCountInlineEdit initialValue={120} />);
    expect(screen.getByText("Проценка: 120")).toBeInTheDocument();
    unmount();
  });

  it("clicking turns the button into an input, Enter saves through the existing API call", async () => {
    mockFetch();
    render(<GuestCountInlineEdit initialValue={120} />);
    const input = openEditor();
    fireEvent.change(input, { target: { value: "150" } });
    fireEvent.keyDown(input, { key: "Enter" });

    await waitFor(() =>
      expect(global.fetch).toHaveBeenCalledWith(
        "/api/couple/guest-count",
        expect.objectContaining({ method: "PATCH", body: JSON.stringify({ guest_count_estimate: 150 }) }),
      ),
    );
    expect(await screen.findByText("Зачувано")).toBeInTheDocument();
    expect(screen.getByText("Проценка: 150")).toBeInTheDocument();
  });

  it("the ✓ button saves too, and clearing the field saves null", async () => {
    mockFetch();
    render(<GuestCountInlineEdit initialValue={120} />);
    fireEvent.change(openEditor(), { target: { value: "" } });
    fireEvent.click(screen.getByRole("button", { name: "Зачувај проценка" }));

    await waitFor(() =>
      expect(global.fetch).toHaveBeenCalledWith(
        "/api/couple/guest-count",
        expect.objectContaining({ body: JSON.stringify({ guest_count_estimate: null }) }),
      ),
    );
    expect(await screen.findByText("Додајте проценка на гости")).toBeInTheDocument();
  });

  it("Escape cancels without saving", () => {
    mockFetch();
    render(<GuestCountInlineEdit initialValue={120} />);
    const input = openEditor();
    fireEvent.change(input, { target: { value: "999" } });
    fireEvent.keyDown(input, { key: "Escape" });

    expect(global.fetch).not.toHaveBeenCalled();
    expect(screen.getByText("Проценка: 120")).toBeInTheDocument();
  });

  it("leaving the field saves nothing (0181: a half-typed number is never saved)", () => {
    mockFetch();
    render(<GuestCountInlineEdit initialValue={120} />);
    const input = openEditor();
    fireEvent.change(input, { target: { value: "2" } });
    fireEvent.blur(input);

    expect(global.fetch).not.toHaveBeenCalled();
    expect(screen.getByLabelText("Проценка на бројот на гости")).toHaveValue(2);
  });

  it("refuses an invalid number with a message, saving nothing", () => {
    mockFetch();
    render(<GuestCountInlineEdit initialValue={120} />);
    const input = openEditor();
    fireEvent.change(input, { target: { value: "12.5" } });
    fireEvent.keyDown(input, { key: "Enter" });

    expect(screen.getByRole("alert")).toHaveTextContent(ESTIMATE_INVALID_ERROR);
    expect(global.fetch).not.toHaveBeenCalled();
  });

  it("shows an error and keeps the old value when the save fails", async () => {
    mockFetch(false, { error: "Не успеа." });
    render(<GuestCountInlineEdit initialValue={120} />);
    const input = openEditor();
    fireEvent.change(input, { target: { value: "200" } });
    fireEvent.keyDown(input, { key: "Enter" });

    expect(await screen.findByText("Не успеа.")).toBeInTheDocument();
    expect(screen.getByText("Проценка: 120")).toBeInTheDocument();
  });

  it("sends the loaded version and uses the one the save returns for the next save", async () => {
    global.fetch = vi
      .fn()
      .mockResolvedValueOnce({ ok: true, status: 200, json: async () => ({ guest_count_estimate: 150, updated_at: "2026-12-11T10:00:00+00:00" }) })
      .mockResolvedValueOnce({ ok: true, status: 200, json: async () => ({ guest_count_estimate: 160, updated_at: "2026-12-11T10:01:00+00:00" }) });
    render(<GuestCountInlineEdit initialValue={120} initialUpdatedAt="2026-12-11T09:00:00+00:00" />);
    fireEvent.change(openEditor(), { target: { value: "150" } });
    fireEvent.click(screen.getByRole("button", { name: "Зачувај проценка" }));
    await screen.findByText("Проценка: 150");
    expect(JSON.parse((global.fetch as ReturnType<typeof vi.fn>).mock.calls[0][1].body)).toEqual({ guest_count_estimate: 150, updated_at: "2026-12-11T09:00:00+00:00" });

    fireEvent.change(openEditor(), { target: { value: "160" } });
    fireEvent.click(screen.getByRole("button", { name: "Зачувај проценка" }));
    await screen.findByText("Проценка: 160");
    expect(JSON.parse((global.fetch as ReturnType<typeof vi.fn>).mock.calls[1][1].body).updated_at).toBe("2026-12-11T10:00:00+00:00");
  });

  it("a 409 shows the conflict with their number and keeps the typed one; both buttons work", async () => {
    const conflict = { ok: false, status: 409, json: async () => ({ error: "x", current: { guest_count_estimate: 90, updated_at: "2026-12-11T09:30:00+00:00" } }) };
    global.fetch = vi.fn().mockResolvedValueOnce(conflict).mockResolvedValueOnce({ ok: true, status: 200, json: async () => ({ guest_count_estimate: 200, updated_at: "2026-12-11T09:40:00+00:00" }) });
    render(<GuestCountInlineEdit initialValue={120} initialUpdatedAt="2026-12-11T09:00:00+00:00" />);
    fireEvent.change(openEditor(), { target: { value: "200" } });
    fireEvent.click(screen.getByRole("button", { name: "Зачувај проценка" }));

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Некој друг го измени ова во меѓувреме");
    expect(alert).toHaveTextContent("90");
    expect(screen.getByLabelText("Проценка на бројот на гости")).toHaveValue(200);

    fireEvent.click(screen.getByRole("button", { name: "Задржи го моето" }));
    await screen.findByText("Проценка: 200");
    expect(JSON.parse((global.fetch as ReturnType<typeof vi.fn>).mock.calls[1][1].body)).toEqual({ guest_count_estimate: 200, updated_at: "2026-12-11T09:30:00+00:00" });
  });

  it("'Земи ја нивната' shows their number and saves nothing", async () => {
    global.fetch = vi.fn().mockResolvedValue({ ok: false, status: 409, json: async () => ({ error: "x", current: { guest_count_estimate: 90, updated_at: "2026-12-11T09:30:00+00:00" } }) });
    render(<GuestCountInlineEdit initialValue={120} initialUpdatedAt="2026-12-11T09:00:00+00:00" />);
    fireEvent.change(openEditor(), { target: { value: "200" } });
    fireEvent.click(screen.getByRole("button", { name: "Зачувај проценка" }));
    await screen.findByRole("alert");
    fireEvent.click(screen.getByRole("button", { name: "Земи ја нивната" }));
    expect(await screen.findByText("Проценка: 90")).toBeInTheDocument();
    expect(global.fetch).toHaveBeenCalledTimes(1);
  });
});
