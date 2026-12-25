import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { ManagerElevationProvider } from "@/components/venue/shell/ManagerElevationContext";
import { ManagerLoginModal, ManagerNote } from "@/components/venue/shell/ManagerNote";

// T1.1: a "managers only" note opens the sign-in itself.

const mockFetch = vi.fn();
beforeEach(() => {
  sessionStorage.clear();
  mockFetch.mockReset();
  vi.stubGlobal("fetch", mockFetch);
});

function renderNote() {
  render(
    <ManagerElevationProvider venueName="Сала Езеро">
      <ManagerNote>Мени менува само менаџер.</ManagerNote>
      <ManagerLoginModal />
    </ManagerElevationProvider>,
  );
  fireEvent.click(screen.getByRole("button", { name: "Отклучи како менаџер" }));
}

describe("ManagerNote", () => {
  it("opens the sign-in, stays open on a wrong password and closes on success", async () => {
    renderNote();
    expect(screen.getByRole("heading", { name: "Најава како менаџер" })).toBeInTheDocument();
    expect(screen.getByLabelText("Име")).toHaveFocus();

    mockFetch.mockResolvedValueOnce({ ok: false, json: async () => ({ error: "Неточно име или лозинка." }) });
    fireEvent.change(screen.getByLabelText("Име"), { target: { value: "Марко" } });
    fireEvent.change(screen.getByLabelText("Лозинка"), { target: { value: "pw" } });
    fireEvent.click(screen.getByRole("button", { name: "Најави се" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Неточно име или лозинка.");

    mockFetch.mockResolvedValueOnce({ ok: true, json: async () => ({ token: "t", expiresAt: new Date(Date.now() + 60_000).toISOString(), managerName: "Марко" }) });
    fireEvent.click(screen.getByRole("button", { name: "Најави се" }));
    await vi.waitFor(() => expect(screen.queryByRole("heading", { name: "Најава како менаџер" })).toBeNull());
  });

  it("two fields get a small window, not the wide one of a form", () => {
    renderNote();
    expect(screen.getByRole("heading", { name: "Најава како менаџер" }).closest(".modal-panel")).toHaveClass("small");
  });

  it("can be closed without signing in", () => {
    renderNote();
    fireEvent.click(screen.getByRole("button", { name: "Откажи" }));
    expect(screen.queryByRole("heading", { name: "Најава како менаџер" })).toBeNull();
    expect(mockFetch).not.toHaveBeenCalled();
  });
});
