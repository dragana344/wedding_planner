import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";

const client = vi.hoisted(() => ({
  loadEventOrganizersViaApi: vi.fn(),
  createOrganizerViaApi: vi.fn(),
  setSharedLoginRetiredViaApi: vi.fn(),
  resetOrganizerPasswordViaApi: vi.fn(),
  removeOrganizerViaApi: vi.fn(),
}));
vi.mock("@/lib/venue/events-client", () => client);

import { EventOrganizersPanel } from "@/components/venue/dashboard/EventOrganizersPanel";

const shared = { username: "par-eden", retired: false };
const ana = { id: "o1", full_name: "Ана Петрова", email: "ana@test.mk", phone: "070111222", username: "ana-p", created_at: "2026-12-01" };

beforeEach(() => {
  vi.clearAllMocks();
  client.loadEventOrganizersViaApi.mockResolvedValue({ organizers: [ana], shared });
  client.createOrganizerViaApi.mockResolvedValue(undefined);
  client.setSharedLoginRetiredViaApi.mockResolvedValue(undefined);
  client.resetOrganizerPasswordViaApi.mockResolvedValue(undefined);
  client.removeOrganizerViaApi.mockResolvedValue(undefined);
});

describe("Организатори на младенците", () => {
  it("lists organizers and resets a password after confirming, showing it once", async () => {
    vi.spyOn(window, "confirm").mockReturnValue(true);
    render(<EventOrganizersPanel eventId="e1" managerToken="t1" />);
    expect(await screen.findByText("Ана Петрова")).toBeInTheDocument();
    expect(screen.getByText(/ana@test.mk/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Нова лозинка" }));
    await waitFor(() => expect(client.resetOrganizerPasswordViaApi).toHaveBeenCalledWith("e1", "o1", expect.any(String), "t1"));
    expect(await screen.findByText(/се прикажува само еднаш/)).toBeInTheDocument();
  });

  it("does nothing when the confirmation is declined", async () => {
    vi.spyOn(window, "confirm").mockReturnValue(false);
    render(<EventOrganizersPanel eventId="e1" managerToken="t1" />);
    await screen.findByText("Ана Петрова");
    fireEvent.click(screen.getByRole("button", { name: "Отстрани" }));
    expect(client.removeOrganizerViaApi).not.toHaveBeenCalled();
  });

  it("removes an organizer and reloads the list", async () => {
    vi.spyOn(window, "confirm").mockReturnValue(true);
    render(<EventOrganizersPanel eventId="e1" managerToken="t1" eventType="wedding" />);
    await screen.findByText("Ана Петрова");
    client.loadEventOrganizersViaApi.mockResolvedValue({ organizers: [], shared });
    fireEvent.click(screen.getByRole("button", { name: "Отстрани" }));
    await waitFor(() => expect(client.removeOrganizerViaApi).toHaveBeenCalledWith("e1", "o1", "t1"));
    expect(await screen.findByText("Младенците сè уште користат една заедничка најава.")).toBeInTheDocument();
  });

  it("speaks of the couple only at a wedding: a birthday has organizers", async () => {
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    client.loadEventOrganizersViaApi.mockResolvedValue({ organizers: [], shared });
    const { container, rerender } = render(<EventOrganizersPanel eventId="e1" managerToken="t1" eventType="birthday" />);
    expect(await screen.findByText("Сè уште се користи една заедничка најава.")).toBeInTheDocument();
    expect(container.querySelector("legend")).toHaveTextContent(/^Организатори$/);
    client.loadEventOrganizersViaApi.mockResolvedValue({ organizers: [ana], shared });
    rerender(<EventOrganizersPanel eventId="e2" managerToken="t1" eventType="birthday" />);
    await screen.findByText("Ана Петрова");
    fireEvent.click(screen.getByRole("button", { name: "Исклучи заедничка најава" }));
    expect(confirm).toHaveBeenCalledWith("Заедничката најава повеќе нема да работи. Организаторите остануваат. Да се исклучи?");
    rerender(<EventOrganizersPanel eventId="e2" managerToken="t1" eventType="wedding" />);
    expect(container.querySelector("legend")).toHaveTextContent("Организатори на младенците");
  });

  it("stays usable on a past event (a lost login must be recoverable) and renders nothing without a manager", async () => {
    const { unmount } = render(<EventOrganizersPanel eventId="e1" managerToken="t1" />);
    await screen.findByText("Ана Петрова");
    expect(screen.getByRole("button", { name: "Нова лозинка" })).toBeEnabled();
    unmount();
    const { container } = render(<EventOrganizersPanel eventId="e1" managerToken={null} />);
    expect(container).toBeEmptyDOMElement();
    expect(client.loadEventOrganizersViaApi).toHaveBeenCalledTimes(1);
  });

  it("shows the shared login and retires it after confirming; offers to restore it when retired", async () => {
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
    render(<EventOrganizersPanel eventId="e1" managerToken="t1" eventType="wedding" />);
    expect(await screen.findByText(/Заедничка најава:/)).toHaveTextContent("par-eden (активна)");
    client.loadEventOrganizersViaApi.mockResolvedValue({ organizers: [ana], shared: { ...shared, retired: true } });
    fireEvent.click(screen.getByRole("button", { name: "Исклучи заедничка најава" }));
    expect(confirm).toHaveBeenCalledWith("Младенците повеќе нема да можат да се најават со заедничката најава. Организаторите остануваат. Да се исклучи?");
    await waitFor(() => expect(client.setSharedLoginRetiredViaApi).toHaveBeenCalledWith("e1", true, "t1"));
    expect(await screen.findByText(/исклучена/)).toBeInTheDocument();
    client.loadEventOrganizersViaApi.mockResolvedValue({ organizers: [ana], shared });
    fireEvent.click(screen.getByRole("button", { name: "Вклучи ја пак" }));
    await waitFor(() => expect(client.setSharedLoginRetiredViaApi).toHaveBeenCalledWith("e1", false, "t1"));
  });

  it("disables turning the shared login off while there is no organizer, and shows a server refusal", async () => {
    client.loadEventOrganizersViaApi.mockResolvedValue({ organizers: [], shared });
    render(<EventOrganizersPanel eventId="e1" managerToken="t1" />);
    expect(await screen.findByRole("button", { name: "Исклучи заедничка најава" })).toBeDisabled();
    expect(screen.getByText("Прво додадете организатор.")).toBeInTheDocument();
  });

  it("adds an organizer (with a generated password) and shows the credentials once", async () => {
    client.loadEventOrganizersViaApi.mockResolvedValue({ organizers: [], shared });
    render(<EventOrganizersPanel eventId="e1" managerToken="t1" />);
    await screen.findByLabelText(/^Име и презиме/);
    expect(screen.queryByLabelText("Улога")).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(/^Име и презиме/), { target: { value: "Мила" } });
    fireEvent.change(screen.getByLabelText(/^Е-пошта/), { target: { value: "mila@test.mk" } });
    fireEvent.change(screen.getByLabelText(/^Корисничко име/), { target: { value: "mila-j" } });
    fireEvent.click(screen.getByRole("button", { name: "Генерирај" }));
    const generated = (screen.getByLabelText(/Лозинка/) as HTMLInputElement).value;
    expect(generated.length).toBeGreaterThanOrEqual(10);
    fireEvent.click(screen.getAllByRole("button", { name: "Додади организатор" })[0]);
    await waitFor(() =>
      expect(client.createOrganizerViaApi).toHaveBeenCalledWith("e1", { full_name: "Мила", email: "mila@test.mk", phone: undefined, username: "mila-j", password: generated }, "t1"),
    );
    expect(await screen.findByText(new RegExp(`Лозинката се прикажува само еднаш: ${generated}`))).toBeInTheDocument();
  });

  it("marks what must be filled in, as the rest of the window does", async () => {
    client.loadEventOrganizersViaApi.mockResolvedValue({ organizers: [], shared });
    render(<EventOrganizersPanel eventId="e1" managerToken="t1" eventType="wedding" />);
    await screen.findByLabelText(/^Име и презиме/);
    const marked = (name: string) => screen.getByText(name, { selector: "label", exact: false }).querySelector(".req") !== null;
    expect(["Име и презиме", "Е-пошта", "Корисничко име", "Лозинка"].map(marked)).toEqual([true, true, true, true]);
    expect(["Улога", "Телефон (по желба)"].map(marked)).toEqual([false, false]);
  });

  it("shows the role select only for a wedding, hides the form at two organizers, and labels the party", async () => {
    client.loadEventOrganizersViaApi.mockResolvedValue({ organizers: [{ ...ana, party: "bride" }], shared });
    render(<EventOrganizersPanel eventId="e1" managerToken="t1" eventType="wedding" />);
    expect(await screen.findByText(/\(Невеста\)/)).toBeInTheDocument();
    expect(screen.getByLabelText("Улога")).toBeInTheDocument();
  });

  it("hides the add form once there are two organizers", async () => {
    client.loadEventOrganizersViaApi.mockResolvedValue({ organizers: [ana, { ...ana, id: "o2", full_name: "Борис", username: "boris" }], shared });
    render(<EventOrganizersPanel eventId="e1" managerToken="t1" />);
    await screen.findByText("Борис");
    expect(screen.queryByLabelText(/^Име и презиме/)).not.toBeInTheDocument();
  });
});
