import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { AccountClient } from "@/components/couple/AccountClient";

// Group D 4b: the "Сметка" page — username and "Смени лозинка".

function fill(current: string, next: string, repeat: string) {
  fireEvent.change(screen.getByLabelText("Тековна лозинка"), { target: { value: current } });
  fireEvent.change(screen.getByLabelText("Нова лозинка"), { target: { value: next } });
  fireEvent.change(screen.getByLabelText("Повторете ја новата лозинка"), { target: { value: repeat } });
}
const submit = () => fireEvent.click(screen.getByRole("button", { name: "Смени лозинка" }));

beforeEach(() => {
  global.fetch = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ ok: true }) });
});

describe("AccountClient", () => {
  it("shows the username and three password fields, none of them readable", () => {
    render(<AccountClient username="ana-i-marko" organizerSide={null} />);
    expect(screen.getByRole("heading", { name: "Сметка" })).toBeInTheDocument();
    expect(screen.getByText("ana-i-marko")).toBeInTheDocument();
    expect(screen.queryByText(/Ко-организатор/)).not.toBeInTheDocument();
    for (const label of ["Тековна лозинка", "Нова лозинка", "Повторете ја новата лозинка"]) {
      expect(screen.getByLabelText(label)).toHaveAttribute("type", "password");
    }
    expect(screen.getByText("Најмалку 10 знаци.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Смени лозинка" })).toBeDisabled();
  });

  it("refuses a new password under 10 characters without calling the server", () => {
    render(<AccountClient username="ana-i-marko" organizerSide={null} />);
    fill("old-password-1", "short", "short");
    submit();
    expect(screen.getByRole("alert")).toHaveTextContent("Лозинката мора да има најмалку 10 знаци.");
    expect(global.fetch).not.toHaveBeenCalled();
  });

  it("refuses when the two new passwords differ, without calling the server", () => {
    render(<AccountClient username="ana-i-marko" organizerSide={null} />);
    fill("old-password-1", "brand-new-password", "brand-new-passwort");
    submit();
    expect(screen.getByRole("alert")).toHaveTextContent("Новите лозинки не се исти.");
    expect(global.fetch).not.toHaveBeenCalled();
  });

  it("shows the server's message for a wrong current password and keeps what was typed", async () => {
    global.fetch = vi.fn().mockResolvedValue({ ok: false, json: async () => ({ error: "Тековната лозинка не е точна." }) });
    render(<AccountClient username="ana-i-marko" organizerSide={null} />);
    fill("wrong-password", "brand-new-password", "brand-new-password");
    submit();
    expect(await screen.findByRole("alert")).toHaveTextContent("Тековната лозинка не е точна.");
    expect(screen.getByLabelText("Нова лозинка")).toHaveValue("brand-new-password");
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });

  it("sends the current and the new password, then says the other devices were signed out and empties the form", async () => {
    render(<AccountClient username="ana-i-marko" organizerSide={null} />);
    fill("old-password-1", "brand-new-password", "brand-new-password");
    submit();
    await waitFor(() =>
      expect(global.fetch).toHaveBeenCalledWith(
        "/api/couple/account/password",
        expect.objectContaining({ method: "POST", body: JSON.stringify({ current_password: "old-password-1", new_password: "brand-new-password" }) }),
      ),
    );
    expect(await screen.findByRole("status")).toHaveTextContent("Лозинката е сменета. Другите уреди се одјавени.");
    expect(screen.getByLabelText("Тековна лозинка")).toHaveValue("");
    expect(screen.getByLabelText("Нова лозинка")).toHaveValue("");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("tells a co-organizer it is their own login, and changes their own password the same way", async () => {
    render(<AccountClient username="majka-na-nevestata" organizerSide="bride" />);
    expect(screen.getByText("Ко-организатор — страна на невестата")).toBeInTheDocument();
    fill("co-password-123", "co-new-password-1", "co-new-password-1");
    submit();
    expect(await screen.findByRole("status")).toHaveTextContent("Лозинката е сменета. Другите уреди се одјавени.");
  });
});
