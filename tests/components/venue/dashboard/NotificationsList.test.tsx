import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { NotificationsList } from "@/components/venue/dashboard/NotificationsList";
import { ManagerElevationContext } from "@/components/venue/shell/ManagerElevationContext";
import * as changesClient from "@/lib/venue/changes-client";
import * as numbersClient from "@/lib/venue/menu-numbers-client";
import type { VenueNotification } from "@/lib/venue/notifications";

const refresh = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));

afterEach(() => {
  vi.restoreAllMocks();
  refresh.mockClear();
});

const base: VenueNotification = {
  id: "n1", at: "2028-01-01T10:00:00Z", kind: "event_created", color: "blue", unseen: false, title: "Нов настан", detail: null, eventId: null,
};
const change: VenueNotification = {
  id: "c1", at: "2028-01-01T11:00:00Z", kind: "couple_change", color: "yellow", unseen: true, title: "Број на гости · Ана & Марко", detail: "100 → 120", eventId: "e1",
  seenAction: { eventId: "e1", section: "guest_count", upTo: "2028-01-01T11:00:00.123456+00:00" },
};
const numbers: VenueNotification = {
  id: "m1", at: "2028-01-01T12:00:00Z", kind: "menu_numbers", color: "green", unseen: true, title: "Бројки за мени · Ана & Марко", detail: "Вкупно 80", eventId: "e1",
  seenAction: { eventId: "e1", section: "menu_numbers", upTo: "2028-01-01T12:00:00Z", submissionId: "s1" },
};

function manager(ui: React.ReactElement, token: string | null = "tok") {
  const value = { token, managerName: token ? "Мена" : null } as React.ContextType<typeof ManagerElevationContext>;
  return render(<ManagerElevationContext.Provider value={value}>{ui}</ManagerElevationContext.Provider>);
}

describe("NotificationsList", () => {
  it("renders each row as a card: icon tile, title/detail, then the time", () => {
    const { container } = render(<NotificationsList items={[base]} today="2028-01-01" />);
    const row = container.querySelector(".nf-row")!;
    expect(row.children[0]).toHaveClass("nf-icon");
    expect(row.children[1]).toHaveClass("nf-body");
    expect(row.children[2]).toHaveClass("nf-time");
    expect(row.children[2]).toHaveTextContent("11:00"); // 10:00Z in Skopje
  });

  it("shows each pill's count without changing its link name", () => {
    render(<NotificationsList items={[base]} today="2028-01-01" legend={{ active: null, params: {}, counts: { all: 3, blue: 2, yellow: 1 } }} />);
    expect(screen.getByRole("link", { name: "Сите" })).toHaveTextContent("Сите3");
    expect(screen.getByRole("link", { name: "Настани" })).toHaveTextContent("Настани2");
    expect(screen.getByRole("link", { name: "Приватност" })).toHaveTextContent("Приватност0");
  });

  it("searches titles and details, with a no-match message", () => {
    render(<NotificationsList items={[base, change]} today="2028-01-01" legend={{ active: null, params: {} }} />);
    const search = screen.getByRole("searchbox", { name: "Пребарај известување" });
    fireEvent.change(search, { target: { value: "120" } });
    expect(screen.getByText("Број на гости · Ана & Марко")).toBeInTheDocument();
    expect(screen.queryByText("Нов настан")).not.toBeInTheDocument();
    fireEvent.change(search, { target: { value: "нема-такво" } });
    expect(screen.getByText("Нема известувања за „нема-такво“.")).toHaveClass("s4-empty");
  });

  it("finds an amount or a time as people type it, with plain spaces", () => {
    const paid: VenueNotification = { ...change, id: "c2", title: "Финансии · Ана & Марко", detail: "Капаро: 0\u00a0ден → 120.000\u00a0ден, 18:00\u00a0–\u2060\u00a001:00" };
    render(<NotificationsList items={[base, paid]} today="2028-01-01" legend={{ active: null, params: {} }} />);
    const search = screen.getByRole("searchbox", { name: "Пребарај известување" });
    for (const typed of ["120.000 ден", "18:00 – 01:00", "  капаро:  0 ден"]) {
      fireEvent.change(search, { target: { value: typed } });
      expect(screen.getByText("Финансии · Ана & Марко")).toBeInTheDocument();
      expect(screen.queryByText("Нов настан")).not.toBeInTheDocument();
    }
  });

  it("shows the legend as filter links that keep other params, marks the active one, and clears with Сите", () => {
    render(<NotificationsList items={[base]} today="2028-01-01" legend={{ active: "green", params: { notifFrom: "2028-01-01" } }} />);
    const yellow = screen.getByRole("link", { name: "Промени од парот" });
    expect(yellow.getAttribute("href")).toBe("/venue/notifications?notifFrom=2028-01-01&color=yellow");
    expect(screen.getByRole("link", { name: "Бројки за мени" })).toHaveAttribute("aria-current", "true");
    expect(yellow).not.toHaveAttribute("aria-current");
    expect(screen.getAllByRole("link").filter((l) => ["Настани", "Пристап и поставки", "Приватност"].includes(l.textContent ?? ""))).toHaveLength(3);
    expect(screen.getByRole("link", { name: "Сите" }).getAttribute("href")).toBe("/venue/notifications?notifFrom=2028-01-01");
  });

  it("shows the manager filter as links that keep other params, marks the active one, and clears with Сите (0133/0188)", () => {
    render(
      <NotificationsList
        items={[base]}
        today="2028-01-01"
        managerFilter={{ active: "Ана", options: ["Ана", "Горан"], params: { notifFrom: "2028-01-01", color: "red" } }}
      />,
    );
    const ana = screen.getByRole("link", { name: "Ана" });
    expect(ana).toHaveAttribute("aria-current", "true");
    expect(decodeURIComponent(ana.getAttribute("href")!)).toBe("/venue/notifications?notifFrom=2028-01-01&color=red&manager=Ана");
    const goran = screen.getByRole("link", { name: "Горан" });
    expect(goran).not.toHaveAttribute("aria-current");
    expect(decodeURIComponent(goran.getAttribute("href")!)).toBe("/venue/notifications?notifFrom=2028-01-01&color=red&manager=Горан");
    const all = screen.getByRole("link", { name: "Сите" });
    expect(all.getAttribute("href")).toBe("/venue/notifications?notifFrom=2028-01-01&color=red");
  });

  it("gives each row its colour class and the unseen sign only when unseen", () => {
    const { container } = render(<NotificationsList items={[base, change]} today="2028-01-01" />);
    const rows = container.querySelectorAll(".nf-row");
    expect(rows[0]).toHaveClass("notif-blue");
    expect(rows[1]).toHaveClass("notif-yellow");
    expect(container.querySelectorAll(".nf-row.notif-blue")).toHaveLength(1);
    expect([...rows].map((row) => row.classList.contains("is-unseen"))).toEqual([false, true]);
  });

  it("hides Видено without a manager and shows it with one", () => {
    const { unmount } = manager(<NotificationsList items={[change]} today="2028-01-01" />, null);
    expect(screen.queryByRole("button", { name: "Видено" })).not.toBeInTheDocument();
    unmount();
    manager(<NotificationsList items={[change]} today="2028-01-01" />);
    expect(screen.getByRole("button", { name: "Видено" })).toBeInTheDocument();
  });

  it("works without any elevation provider (no button)", () => {
    render(<NotificationsList items={[change]} today="2028-01-01" />);
    expect(screen.queryByRole("button", { name: "Видено" })).not.toBeInTheDocument();
  });

  it("a change Видено sends the exact upTo, then refreshes", async () => {
    const spy = vi.spyOn(changesClient, "markChangesSeenViaApi").mockResolvedValue({ newer: false });
    manager(<NotificationsList items={[change]} today="2028-01-01" />);
    fireEvent.click(screen.getByRole("button", { name: "Видено" }));
    await waitFor(() => expect(refresh).toHaveBeenCalled());
    expect(spy).toHaveBeenCalledWith("e1", "guest_count", "2028-01-01T11:00:00.123456+00:00", "tok");
  });

  it("a menu-numbers Видено uses the submission helper", async () => {
    const spy = vi.spyOn(numbersClient, "markMenuNumbersSeenViaApi").mockResolvedValue();
    manager(<NotificationsList items={[numbers]} today="2028-01-01" />);
    fireEvent.click(screen.getByRole("button", { name: "Видено" }));
    await waitFor(() => expect(refresh).toHaveBeenCalled());
    expect(spy).toHaveBeenCalledWith("e1", "s1", "tok");
  });

  it("asks for a refresh when newer changes arrived", async () => {
    vi.spyOn(changesClient, "markChangesSeenViaApi").mockResolvedValue({ newer: true });
    manager(<NotificationsList items={[change]} today="2028-01-01" />);
    fireEvent.click(screen.getByRole("button", { name: "Видено" }));
    expect(await screen.findByRole("status")).toHaveTextContent("Има нови промени - освежете.");
  });

  it("shows a stale-numbers conflict as the refresh note and other errors as alerts", async () => {
    vi.spyOn(numbersClient, "markMenuNumbersSeenViaApi").mockRejectedValueOnce(new numbersClient.NewerMenuNumbersError("x"));
    manager(<NotificationsList items={[numbers]} today="2028-01-01" />);
    fireEvent.click(screen.getByRole("button", { name: "Видено" }));
    expect(await screen.findByRole("status")).toHaveTextContent("Има нови промени - освежете.");
    vi.spyOn(numbersClient, "markMenuNumbersSeenViaApi").mockRejectedValueOnce(new Error("Нема дозвола"));
    fireEvent.click(screen.getByRole("button", { name: "Видено" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Нема дозвола");
  });
});
