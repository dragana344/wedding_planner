import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { OrganizersPanel } from "@/components/couple/OrganizersPanel";
import { AccountClient } from "@/components/couple/AccountClient";

const ana = { id: "o1", full_name: "Ана Петрова", email: "ana@example.com", phone: "070 111 222", party: null, username: "ana", created_at: "2027-01-01T10:00:00Z" };
const marko = { id: "o2", full_name: "Марко Петров", email: null, phone: null, party: null, username: "marko", created_at: "2027-01-02T10:00:00Z" };

function lastCall() {
  const calls = (global.fetch as ReturnType<typeof vi.fn>).mock.calls;
  return calls[calls.length - 1];
}

describe("OrganizersPanel", () => {
  it("lists organizers with name, username, e-mail and phone", () => {
    render(<OrganizersPanel initial={[ana]} />);
    expect(screen.getByText("Ана Петрова")).toBeInTheDocument();
    expect(screen.getByText("Корисничко име: ana")).toBeInTheDocument();
    expect(screen.getByText("ana@example.com")).toBeInTheDocument();
    expect(screen.getByText("070 111 222")).toBeInTheDocument();
  });

  it("posts the new organizer with a generated password and shows it once", async () => {
    global.fetch = vi.fn().mockResolvedValue({ ok: true, json: async () => marko });
    render(<OrganizersPanel initial={[ana]} />);
    fireEvent.change(screen.getByLabelText("Име и презиме"), { target: { value: "Марко Петров" } });
    fireEvent.change(screen.getByLabelText("Е-пошта"), { target: { value: "marko@example.com" } });
    fireEvent.change(screen.getByLabelText("Корисничко име"), { target: { value: "marko" } });
    const password = (screen.getByLabelText("Лозинка") as HTMLInputElement).value;
    expect(password).toMatch(/^[A-Za-z0-9]{12}$/);
    expect(screen.getByText("Најмалку 10 знаци.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Додади организатор" }));
    await waitFor(() => expect(global.fetch).toHaveBeenCalledWith("/api/couple/organizers", expect.objectContaining({ method: "POST" })));
    expect(JSON.parse(lastCall()[1].body)).toEqual({ full_name: "Марко Петров", email: "marko@example.com", phone: "", party: "", username: "marko", password });
    const details = await screen.findByRole("status");
    expect(details).toHaveTextContent(password);
    expect(details).toHaveTextContent("marko");
    // two organizers now: the form is gone
    expect(screen.queryByRole("button", { name: "Додади организатор" })).not.toBeInTheDocument();
  });

  it("hides the add form at two organizers and has no remove or reset buttons", () => {
    render(<OrganizersPanel initial={[ana, marko]} />);
    expect(screen.queryByRole("button", { name: "Додади организатор" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Избриши|Нова лозинка/ })).not.toBeInTheDocument();
  });

  it("shows the server's error", async () => {
    global.fetch = vi.fn().mockResolvedValue({ ok: false, json: async () => ({ error: "Најмногу двајца организатори по настан." }) });
    render(<OrganizersPanel initial={[]} />);
    fireEvent.change(screen.getByLabelText("Име и презиме"), { target: { value: "Ана" } });
    fireEvent.change(screen.getByLabelText("Е-пошта"), { target: { value: "ana@example.com" } });
    fireEvent.change(screen.getByLabelText("Корисничко име"), { target: { value: "ana" } });
    fireEvent.click(screen.getByRole("button", { name: "Додади организатор" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Најмногу двајца организатори по настан.");
  });

  it("saves the organizer's own details through PATCH /me", async () => {
    global.fetch = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ ...ana, full_name: "Ана Новак" }) });
    render(<OrganizersPanel initial={[ana, marko]} me={{ id: "o1", fullName: "Ана Петрова", email: "ana@example.com", phone: "070 111 222" }} />);
    fireEvent.change(screen.getByLabelText("Име и презиме"), { target: { value: "Ана Новак" } });
    fireEvent.click(screen.getByRole("button", { name: "Зачувај ги податоците" }));
    await waitFor(() => expect(global.fetch).toHaveBeenCalledWith("/api/couple/organizers/me", expect.objectContaining({ method: "PATCH" })));
    expect(JSON.parse(lastCall()[1].body)).toEqual({ full_name: "Ана Новак", email: "ana@example.com", phone: "070 111 222", party: "" });
    expect(await screen.findByRole("status")).toHaveTextContent("Податоците се зачувани.");
    expect(screen.getByText("Ана Новак", { selector: "strong" })).toBeInTheDocument();
  });

  it("shows an alert when saving own details fails", async () => {
    global.fetch = vi.fn().mockResolvedValue({ ok: false, json: async () => ({ error: "Внесете име и презиме." }) });
    render(<OrganizersPanel initial={[ana]} me={{ id: "o1", fullName: "Ана", email: "ana@example.com", phone: "" }} />);
    fireEvent.click(screen.getByRole("button", { name: "Зачувај ги податоците" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Внесете име и презиме.");
  });

  it("is shown on the account page for the shared login and for a full organizer", () => {
    const { unmount } = render(<AccountClient username="par" access="main" organizers={[ana]} />);
    expect(screen.getByRole("heading", { name: "Организатори" })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Мои податоци" })).not.toBeInTheDocument();
    unmount();
    render(<AccountClient username="ana" access="full" organizerId="o1" fullName="Ана Петрова" organizers={[ana]} />);
    expect(screen.getByText("Организатор — Ана Петрова")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Мои податоци" })).toBeInTheDocument();
  });

  it("requires the e-mail in the add form and in my details; the phone stays optional", () => {
    render(<OrganizersPanel initial={[ana]} me={{ id: "o1", fullName: "Ана", email: "a@b.mk", phone: "" }} />);
    expect(screen.getByLabelText("Е-пошта", { selector: "#org-email" })).toBeRequired();
    expect(screen.getByLabelText("Е-пошта", { selector: "#my-email" })).toBeRequired();
    expect(screen.getByLabelText("Телефон (по желба)")).not.toBeRequired();
    expect(screen.queryByText("Е-пошта (по желба)")).not.toBeInTheDocument();
  });

  it("shows the Улога select only for weddings", () => {
    const { unmount } = render(<OrganizersPanel initial={[]} eventType="wedding" />);
    const options = Array.from((screen.getByLabelText("Улога") as HTMLSelectElement).options).map((o) => o.textContent);
    expect(options).toEqual(["Без ознака", "Невеста", "Младоженец"]);
    unmount();
    render(<OrganizersPanel initial={[]} eventType="birthday" />);
    expect(screen.queryByLabelText("Улога")).not.toBeInTheDocument();
  });

  it("hides the role already taken by the other organizer and sends the chosen party", async () => {
    global.fetch = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ ...marko, party: "groom" }) });
    render(<OrganizersPanel initial={[{ ...ana, party: "bride" }]} eventType="wedding" />);
    expect(screen.getByText("(Невеста)")).toBeInTheDocument();
    const select = screen.getByLabelText("Улога") as HTMLSelectElement;
    expect(Array.from(select.options).map((o) => o.textContent)).toEqual(["Без ознака", "Младоженец"]);
    fireEvent.change(select, { target: { value: "groom" } });
    fireEvent.change(screen.getByLabelText("Име и презиме"), { target: { value: "Марко Петров" } });
    fireEvent.change(screen.getByLabelText("Е-пошта"), { target: { value: "marko@example.com" } });
    fireEvent.change(screen.getByLabelText("Корисничко име"), { target: { value: "marko" } });
    fireEvent.click(screen.getByRole("button", { name: "Додади организатор" }));
    await waitFor(() => expect(global.fetch).toHaveBeenCalled());
    expect(JSON.parse(lastCall()[1].body).party).toBe("groom");
    expect(await screen.findByText("(Младоженец)")).toBeInTheDocument();
  });

  it("sends the party from my details and hides the other organizer's role", async () => {
    global.fetch = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ ...ana, party: "groom" }) });
    render(
      <OrganizersPanel
        initial={[ana, { ...marko, party: "bride" }]}
        me={{ id: "o1", fullName: "Ана Петрова", email: "ana@example.com", phone: "" }}
        eventType="wedding"
      />,
    );
    const select = screen.getByLabelText("Улога") as HTMLSelectElement;
    expect(Array.from(select.options).map((o) => o.textContent)).toEqual(["Без ознака", "Младоженец"]);
    fireEvent.change(select, { target: { value: "groom" } });
    fireEvent.click(screen.getByRole("button", { name: "Зачувај ги податоците" }));
    await waitFor(() => expect(global.fetch).toHaveBeenCalledWith("/api/couple/organizers/me", expect.objectContaining({ method: "PATCH" })));
    expect(JSON.parse(lastCall()[1].body).party).toBe("groom");
  });

  it("shows the party in the account header line", () => {
    render(<AccountClient username="ana" access="full" organizerId="o1" fullName="Ана Петрова" organizers={[{ ...ana, party: "bride" }]} eventType="wedding" />);
    expect(screen.getByText("Организатор — Ана Петрова (Невеста)")).toBeInTheDocument();
  });
});
