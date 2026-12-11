import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, within } from "@testing-library/react";

// The admin venue page's new panels: storage, support tickets, the venue's
// login (change e-mail behind a confirm step, set-password link reported
// honestly), and the way into the read-only inspect view.
const m = vi.hoisted(() => ({ changeVenueLoginEmail: vi.fn(), sendVenueLoginResetLink: vi.fn(), refresh: vi.fn() }));
vi.mock("@/app/admin/(panel)/venues/[id]/login-actions", () => ({
  changeVenueLoginEmail: (i: unknown) => m.changeVenueLoginEmail(i),
  sendVenueLoginResetLink: (i: unknown) => m.sendVenueLoginResetLink(i),
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: m.refresh, push: vi.fn() }) }));
vi.mock("@/lib/admin/guard", () => ({ requireAdmin: vi.fn() }));

import { VenueStorageView } from "@/components/admin/VenueStoragePanel";
import { VenueTicketsView } from "@/components/admin/VenueTicketsPanel";
import { VenueLoginEmailForm } from "@/components/admin/VenueLoginEmailForm";
import { InspectLink } from "@/components/admin/inspect/InspectLink";

const VENUE = "7c9e6679-7425-40de-944b-e07fc1f90ae7";

beforeEach(() => vi.clearAllMocks());

describe("storage panel", () => {
  it("shows the total, each kind and the heaviest events with date and couple", () => {
    render(
      <VenueStorageView
        storage={{
          totalBytes: 2 * 1024 ** 3,
          photos: { bytes: 300 * 1024 ** 2, count: 120 },
          videos: { bytes: 1.5 * 1024 ** 3, count: 4 },
          greetings: { bytes: 200 * 1024 ** 2, count: 3 },
          invitations: { bytes: 20_000, count: 1 },
          agendaPhotos: { bytes: 0, count: 0 },
          venue: {
            logo: { bytes: 200_000, count: 1 },
            showcase: { bytes: 12 * 1024 ** 2, count: 6 },
            menu: { bytes: 3 * 1024 ** 2, count: 9 },
            pending: { bytes: 0, count: 0 },
          },
          topEvents: [{ eventId: "e1", date: "2026-06-14", coupleNames: "Ана и Марко", bytes: 1.8 * 1024 ** 3, files: 125 }],
          eventsWithFiles: 3,
        }}
      />
    );
    expect(screen.getByRole("heading", { name: "Простор: 2 GB" })).toBeInTheDocument();
    expect(screen.getByText("Видеа во албумот").closest("tr")).toHaveTextContent("41,5 GB");
    expect(screen.getByText("Фотографии на поканите").closest("tr")).toHaveTextContent("1< 1 MB");
    // 0208: the venue's own files, each on its own line.
    expect(screen.getByText("Лого на локалот").closest("tr")).toHaveTextContent("1< 1 MB");
    expect(screen.getByText("Фотографии од настани (на локалот)").closest("tr")).toHaveTextContent("612 MB");
    expect(screen.getByText("Фотографии во менијата").closest("tr")).toHaveTextContent("93 MB");
    expect(screen.getByText("Непотврдени прикачувања").closest("tr")).toHaveTextContent("00 MB");
    expect(screen.getByText(/Настани со најмногу простор \(1 од 3\)/)).toBeInTheDocument();
    const row = screen.getByRole("link", { name: "Ана и Марко" }).closest("tr")!;
    expect(screen.getByRole("link", { name: "Ана и Марко" })).toHaveAttribute("href", "/admin/events/e1");
    expect(within(row).getByText("14.06.2026")).toBeInTheDocument();
    expect(within(row).getByText("1,8 GB")).toBeInTheDocument();
  });

  it("says when nothing is stored yet", () => {
    const empty = { bytes: 0, count: 0 };
    const venue = { logo: empty, showcase: empty, menu: empty, pending: empty };
    render(<VenueStorageView storage={{ totalBytes: 0, photos: empty, videos: empty, greetings: empty, invitations: empty, agendaPhotos: empty, venue, topEvents: [], eventsWithFiles: 0 }} />);
    expect(screen.getByText("Ниеден настан сè уште нема датотеки.")).toBeInTheDocument();
  });
});

describe("tickets panel", () => {
  it("lists each ticket with who sent it, where it is and its status, linking to the thread", () => {
    render(
      <VenueTicketsView
        total={2}
        rows={[
          { id: "t1", subject: "Не работи поканата", source: "couple", coupleNames: "Ана и Марко", status: "new", routing: "venue", awaitingAdmin: false, lastActivityAt: "2026-06-01T10:00:00Z" },
          { id: "t2", subject: "Фактура", source: "venue", coupleNames: null, status: "done", routing: "admin", awaitingAdmin: true, lastActivityAt: "2026-05-01T10:00:00Z" },
        ]}
      />
    );
    expect(screen.getByRole("link", { name: "Не работи поканата" })).toHaveAttribute("href", "/admin/messages/ticket/t1");
    const couple = screen.getByRole("link", { name: "Не работи поканата" }).closest("tr")!;
    expect(within(couple).getByText("Пар: Ана и Марко")).toBeInTheDocument();
    expect(within(couple).getByText("кај локалот")).toBeInTheDocument();
    expect(within(couple).getByText("Ново")).toBeInTheDocument();
    expect(within(couple).getByText("01.06.2026")).toBeInTheDocument();
    const own = screen.getByRole("link", { name: "Фактура" }).closest("tr")!;
    expect(within(own).getByText("Локалот")).toBeInTheDocument();
    expect(within(own).getByText("Чека одговор")).toBeInTheDocument();
  });

  it("says when there are none", () => {
    render(<VenueTicketsView total={0} rows={[]} />);
    expect(screen.getByText("Нема барања од овој локал или неговите парови.")).toBeInTheDocument();
  });
});

describe("venue login panel", () => {
  it("asks for confirmation, explaining what changes for the owner, before changing the address", async () => {
    m.changeVenueLoginEmail.mockResolvedValue({ ok: true, data: { email: "nova@lokal.mk" } });
    render(<VenueLoginEmailForm venueId={VENUE} currentEmail="stara@lokal.mk" />);
    fireEvent.change(screen.getByLabelText("Нова е-пошта за најава"), { target: { value: "Nova@Lokal.mk" } });
    fireEvent.click(screen.getByRole("button", { name: "Смени е-пошта" }));
    expect(m.changeVenueLoginEmail).not.toHaveBeenCalled();
    const dialog = screen.getByRole("alertdialog");
    expect(dialog).toHaveTextContent("Сопственикот ќе се најавува со новата адреса, а локалот ќе биде одјавен од сите уреди (во рок од 1 час).");
    expect(dialog).toHaveTextContent("stara@lokal.mk");
    expect(dialog).toHaveTextContent("nova@lokal.mk");
    fireEvent.click(within(dialog).getByRole("button", { name: "Да, смени" }));
    expect(await screen.findByText("Готово. Локалот сега се најавува со nova@lokal.mk.")).toBeInTheDocument();
    expect(m.changeVenueLoginEmail).toHaveBeenCalledWith({ venueId: VENUE, newEmail: "Nova@Lokal.mk" });
    expect(m.refresh).toHaveBeenCalled();
  });

  it("can cancel the change, and shows a refusal as it comes", async () => {
    m.changeVenueLoginEmail.mockResolvedValue({ ok: false, error: "Веќе постои сметка со оваа е-пошта." });
    render(<VenueLoginEmailForm venueId={VENUE} currentEmail="stara@lokal.mk" />);
    fireEvent.change(screen.getByLabelText("Нова е-пошта за најава"), { target: { value: "zafatena@lokal.mk" } });
    fireEvent.click(screen.getByRole("button", { name: "Смени е-пошта" }));
    fireEvent.click(screen.getByRole("button", { name: "Откажи" }));
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Смени е-пошта" }));
    fireEvent.click(screen.getByRole("button", { name: "Да, смени" }));
    expect(await screen.findByText("Веќе постои сметка со оваа е-пошта.")).toBeInTheDocument();
  });

  it("reports honestly whether the set-password link went out", async () => {
    m.sendVenueLoginResetLink.mockResolvedValueOnce({ ok: true, data: { emailSent: true } }).mockResolvedValueOnce({ ok: true, data: { emailSent: false } });
    render(<VenueLoginEmailForm venueId={VENUE} currentEmail="stara@lokal.mk" />);
    fireEvent.click(screen.getByRole("button", { name: "Испрати линк за нова лозинка" }));
    expect(await screen.findByText("Линкот за нова лозинка е испратен на stara@lokal.mk.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Испрати линк за нова лозинка" }));
    expect(await screen.findByText(/Е-поштата со линк не беше испратена/)).toBeInTheDocument();
    expect(m.sendVenueLoginResetLink).toHaveBeenCalledWith({ venueId: VENUE });
  });
});

describe("inspect link", () => {
  it("opens the read-only view", () => {
    render(<InspectLink venueId={VENUE} />);
    expect(screen.getByRole("link", { name: /Погледни како локалот/ })).toHaveAttribute("href", `/admin/venues/${VENUE}/inspect`);
  });
});

describe("panels that cannot load", () => {
  it("show a short note instead of taking the venue page down", async () => {
    vi.resetModules();
    vi.doMock("@/lib/admin/storage", () => ({ getVenueStorage: vi.fn(async () => Promise.reject(new Error("db down"))) }));
    vi.doMock("@/lib/admin/venue-tickets", () => ({ VENUE_TICKETS_LIMIT: 50, listVenueTickets: vi.fn(async () => Promise.reject(new Error("db down"))) }));
    vi.doMock("@/lib/admin/venue-login-core", () => ({ getVenueLogin: vi.fn(async () => Promise.reject(new Error("db down"))) }));
    const { VenueStoragePanel } = await import("@/components/admin/VenueStoragePanel");
    const { VenueTicketsPanel } = await import("@/components/admin/VenueTicketsPanel");
    const { VenueLoginEmailPanel } = await import("@/components/admin/VenueLoginEmailPanel");
    render(
      <>
        {await VenueStoragePanel({ venueId: VENUE })}
        {await VenueTicketsPanel({ venueId: VENUE })}
        {await VenueLoginEmailPanel({ venueId: VENUE })}
      </>
    );
    expect(screen.getAllByText("Не може да се вчита во моментов. Освежете ја страницата.")).toHaveLength(3);
  });

  it("the login panel explains a venue with several logins or none", async () => {
    vi.resetModules();
    const getVenueLogin = vi.fn().mockResolvedValueOnce({ kind: "several", count: 2 }).mockResolvedValueOnce({ kind: "none" });
    vi.doMock("@/lib/admin/venue-login-core", () => ({ getVenueLogin }));
    const { VenueLoginEmailPanel } = await import("@/components/admin/VenueLoginEmailPanel");
    const { unmount } = render(await VenueLoginEmailPanel({ venueId: VENUE }));
    expect(screen.getByText(/има 2 најави, па не е јасно која ја користи/)).toBeInTheDocument();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
    unmount();
    render(await VenueLoginEmailPanel({ venueId: VENUE }));
    expect(screen.getByText("Овој локал нема најава.")).toBeInTheDocument();
  });
});
