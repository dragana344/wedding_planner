import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, within } from "@testing-library/react";

// /admin/admins: the list, "Додади администратор" (address typed twice, the
// one-time password shown once with a copy button) and removing an admin
// (not yourself, not the last one, after a confirm step).
const m = vi.hoisted(() => ({
  addAdminUser: vi.fn(),
  removeAdminUser: vi.fn(),
  refresh: vi.fn(),
  listAdminUsers: vi.fn(),
  requireAdmin: vi.fn(async () => ({ adminUserId: "a1", requestId: null })),
}));
vi.mock("@/app/admin/(panel)/admins/actions", () => ({
  addAdminUser: (i: unknown) => m.addAdminUser(i),
  removeAdminUser: (i: unknown) => m.removeAdminUser(i),
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: m.refresh, push: vi.fn() }) }));
vi.mock("@/lib/admin/guard", () => ({ requireAdmin: m.requireAdmin }));
vi.mock("@/lib/admin/admin-users-core", () => ({ listAdminUsers: m.listAdminUsers }));

import AdminsPage from "@/app/admin/(panel)/admins/page";

const ADMINS = [
  { id: "a1", email: "jas@team.mk", createdAt: "2026-01-02T10:00:00Z", lastSignInAt: "2026-12-01T10:00:00Z" },
  { id: "a2", email: "drug@team.mk", createdAt: "2026-02-03T10:00:00Z", lastSignInAt: null },
];

beforeEach(() => {
  vi.clearAllMocks();
  m.listAdminUsers.mockResolvedValue(ADMINS);
});

describe("admins page", () => {
  it("lists admins with dates, marks you and offers removal only for others", async () => {
    render(await AdminsPage());
    expect(m.requireAdmin).toHaveBeenCalledWith({ page: true });
    const self = screen.getByText("jas@team.mk").closest("tr")!;
    expect(within(self).getByText("(вие)")).toBeInTheDocument();
    expect(within(self).getByText("02.01.2026")).toBeInTheDocument();
    expect(within(self).queryByRole("button", { name: "Отстрани" })).not.toBeInTheDocument();
    const other = screen.getByText("drug@team.mk").closest("tr")!;
    expect(within(other).getByRole("button", { name: "Отстрани" })).toBeInTheDocument();
  });

  it("offers no removal when only one admin is left", async () => {
    m.listAdminUsers.mockResolvedValue([ADMINS[1]]);
    render(await AdminsPage());
    expect(screen.queryByRole("button", { name: "Отстрани" })).not.toBeInTheDocument();
  });

  it("removes another admin after confirming", async () => {
    m.removeAdminUser.mockResolvedValue({ ok: true, data: null });
    render(await AdminsPage());
    const other = screen.getByText("drug@team.mk").closest("tr")!;
    fireEvent.click(within(other).getByRole("button", { name: "Отстрани" }));
    expect(m.removeAdminUser).not.toHaveBeenCalled();
    expect(within(other).getByRole("alertdialog")).toHaveTextContent("Ќе го изгуби пристапот до админ панелот веднаш.");
    fireEvent.click(within(other).getByRole("button", { name: "Да, отстрани" }));
    await vi.waitFor(() => expect(m.refresh).toHaveBeenCalled());
    expect(m.removeAdminUser).toHaveBeenCalledWith({ userId: "a2" });
  });

  it("shows a refused removal's reason", async () => {
    m.removeAdminUser.mockResolvedValue({ ok: false, error: "Ова е последниот администратор и не може да се отстрани." });
    render(await AdminsPage());
    const other = screen.getByText("drug@team.mk").closest("tr")!;
    fireEvent.click(within(other).getByRole("button", { name: "Отстрани" }));
    fireEvent.click(within(other).getByRole("button", { name: "Да, отстрани" }));
    expect(await within(other).findByRole("alert")).toHaveTextContent("Ова е последниот администратор");
  });

  it("adds an admin only once the address is typed twice, then shows the password once with a copy button", async () => {
    m.addAdminUser.mockResolvedValue({ ok: true, data: { userId: "a3", email: "nov@team.mk", password: "OneTime-Pass-1234", emailSent: false } });
    render(await AdminsPage());
    const button = screen.getByRole("button", { name: "Додади администратор" });
    fireEvent.change(screen.getByLabelText("Е-пошта"), { target: { value: "nov@team.mk" } });
    expect(button).toBeDisabled();
    fireEvent.change(screen.getByLabelText("Повторете ја е-поштата за потврда"), { target: { value: "nov@team.mk" } });
    expect(button).toBeEnabled();
    fireEvent.click(button);
    expect(await screen.findByText("OneTime-Pass-1234")).toBeInTheDocument();
    expect(m.addAdminUser).toHaveBeenCalledWith({ email: "nov@team.mk", confirmEmail: "nov@team.mk" });
    expect(screen.getByRole("button", { name: "Копирај" })).toBeInTheDocument();
    expect(screen.getByText(/Лозинката се прикажува само сега/)).toHaveTextContent("Е-поштата со линк не беше испратена.");
    fireEvent.click(screen.getByRole("button", { name: "Готово" }));
    expect(screen.queryByText("OneTime-Pass-1234")).not.toBeInTheDocument();
  });

  it("shows a refused add's reason", async () => {
    m.addAdminUser.mockResolvedValue({ ok: false, error: "Оваа е-пошта е најава на локал. Администраторот мора да има посебна сметка." });
    render(await AdminsPage());
    fireEvent.change(screen.getByLabelText("Е-пошта"), { target: { value: "lokal@x.mk" } });
    fireEvent.change(screen.getByLabelText("Повторете ја е-поштата за потврда"), { target: { value: "lokal@x.mk" } });
    fireEvent.click(screen.getByRole("button", { name: "Додади администратор" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("најава на локал");
  });
});
