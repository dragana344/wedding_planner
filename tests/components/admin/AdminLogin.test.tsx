import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";

let locationHref = "";
const auth = {
  signInWithPassword: vi.fn(),
  signOut: vi.fn(async () => ({ error: null })),
  getUser: vi.fn(),
  resetPasswordForEmail: vi.fn(async () => ({ data: {}, error: null })),
};
vi.mock("@/lib/supabase/client", () => ({ createBrowserSupabaseClient: () => ({ auth }) }));

import { AdminLogin } from "@/components/admin/AdminLogin";

function signIn() {
  fireEvent.change(screen.getByLabelText("Е-пошта"), { target: { value: "owner@example.com" } });
  fireEvent.change(screen.getByLabelText("Лозинка"), { target: { value: "admin-password-123" } });
  fireEvent.click(screen.getByRole("button", { name: "Најави се" }));
}

beforeEach(() => {
  vi.clearAllMocks();
  locationHref = "";
  Object.defineProperty(window, "location", {
    configurable: true,
    value: {
      origin: "http://admin.localhost:3000",
      get href() {
        return locationHref;
      },
      set href(value: string) {
        locationHref = value;
      },
    },
  });
});

describe("AdminLogin", () => {
  it("refuses an account without the admin role and signs it out", async () => {
    auth.signInWithPassword.mockResolvedValue({ data: {}, error: null });
    auth.getUser.mockResolvedValue({ data: { user: { app_metadata: {} } }, error: null });
    render(<AdminLogin />);
    signIn();
    expect(await screen.findByText("Оваа сметка нема админ пристап.")).toBeInTheDocument();
    expect(auth.signOut).toHaveBeenCalled();
    expect(locationHref).toBe("");
  });

  // T0.4: a full load, so the panel never opens ahead of the session cookie.
  it("opens the panel for an admin with a full page load", async () => {
    auth.signInWithPassword.mockResolvedValue({ data: {}, error: null });
    auth.getUser.mockResolvedValue({ data: { user: { app_metadata: { role: "platform_admin" } } }, error: null });
    render(<AdminLogin />);
    signIn();
    await waitFor(() => expect(locationHref).toBe("/admin"));
  });

  // The restore drill of 2026-12-23: the form blamed the password for every refusal, so nobody could tell why.
  it.each([
    ["a wrong password", { code: "invalid_credentials", message: "Invalid login credentials" }, "Неточен email или лозинка."],
    ["too many tries", { code: "over_request_rate_limit", message: "Request rate limit reached" }, "Премногу обиди. Обидете се повторно за неколку минути."],
    ["no connection", { message: "Failed to fetch", status: 0 }, "Нешто тргна наопаку. Обидете се повторно."],
  ])("says what went wrong and stays on the form: %s", async (_case, error, text) => {
    auth.signInWithPassword.mockResolvedValue({ data: {}, error });
    render(<AdminLogin />);
    signIn();
    expect(await screen.findByText(text)).toBeInTheDocument();
    expect(locationHref).toBe("");
  });

  it("offers a forgot-password link that sends a reset email and can be backed out of", async () => {
    render(<AdminLogin />);
    fireEvent.click(screen.getByRole("button", { name: "Заборавена лозинка?" }));
    expect(screen.getByRole("heading", { name: "Ресетирај лозинка" })).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("Е-пошта"), { target: { value: "admin@example.com" } });
    fireEvent.click(screen.getByRole("button", { name: "Испрати линк за ресетирање" }));
    await waitFor(() => expect(auth.resetPasswordForEmail).toHaveBeenCalledWith("admin@example.com", expect.any(Object)));

    fireEvent.click(screen.getByRole("button", { name: "Назад кон најава" }));
    expect(screen.getByRole("button", { name: "Најави се" })).toBeInTheDocument();
  });
});
