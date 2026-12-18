import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";

const { auth, setAdminFirstPassword, resetPassword } = vi.hoisted(() => ({
  auth: {
    getUser: vi.fn(),
    getClaims: vi.fn(),
    updateUser: vi.fn(),
    signOut: vi.fn(async () => ({ error: null })),
    mfa: { getAuthenticatorAssuranceLevel: vi.fn(), listFactors: vi.fn(), challengeAndVerify: vi.fn() },
  },
  setAdminFirstPassword: vi.fn(),
  resetPassword: vi.fn(),
}));
vi.mock("@/lib/supabase/client", () => ({ createBrowserSupabaseClient: () => ({ auth }) }));
vi.mock("@/app/admin/first-password/actions", () => ({ setAdminFirstPassword }));
vi.mock("@/app/reset-password/actions", () => ({ resetPassword }));

import ResetPasswordPage from "@/app/reset-password/page";

let locationHref = "";
const fetchMock = vi.fn();
const now = () => Math.floor(Date.now() / 1000);
const fromLink = () => ({ data: { claims: { amr: [{ method: "otp", timestamp: now() }] } } });
const fromPassword = () => ({ data: { claims: { amr: [{ method: "password", timestamp: now() }] } } });

function openAt(host: string) {
  Object.defineProperty(window, "location", {
    configurable: true,
    value: {
      host,
      protocol: "https:",
      get href() {
        return locationHref;
      },
      set href(value: string) {
        locationHref = value;
      },
    },
  });
}

beforeEach(() => {
  locationHref = "";
  vi.clearAllMocks();
  vi.stubGlobal("fetch", fetchMock);
  openAt("example.mk");
  auth.getClaims.mockResolvedValue(fromLink());
  auth.mfa.getAuthenticatorAssuranceLevel.mockResolvedValue({ data: { currentLevel: "aal1", nextLevel: "aal1" } });
});

async function save(password: string) {
  fireEvent.change(await screen.findByLabelText("Нова лозинка"), { target: { value: password } });
  fireEvent.click(screen.getByRole("button", { name: "Зачувај лозинка" }));
}

describe("/reset-password", () => {
  it("for a just-opened venue (first-login flag) saves through /api/venue/first-login, so the flag clears too", async () => {
    auth.getUser.mockResolvedValue({ data: { user: { app_metadata: { must_change_password: true } } } });
    // Signed in with the generated password: still allowed, this is their first own password.
    auth.getClaims.mockResolvedValue(fromPassword());
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ ok: true }), { status: 200 }));
    render(<ResetPasswordPage />);
    await save("моја-нова-лозинка");
    await waitFor(() => expect(locationHref).toBe("/venue"));
    expect(fetchMock).toHaveBeenCalledWith("/api/venue/first-login", expect.objectContaining({ body: JSON.stringify({ password: "моја-нова-лозинка" }) }));
    expect(resetPassword).not.toHaveBeenCalled();
  });

  // Group E: an admin added from the panel carries the same flag; the admin panel's action clears it.
  it("for an admin added from the panel (first-login flag) saves through the admin's first-password action", async () => {
    auth.getUser.mockResolvedValue({ data: { user: { app_metadata: { role: "platform_admin", must_change_password: true } } } });
    setAdminFirstPassword.mockResolvedValue({ ok: true, data: null });
    render(<ResetPasswordPage />);
    await save("моја-нова-лозинка");
    // The panel is on its own address, which has its own cookies.
    await waitFor(() => expect(locationHref).toBe("https://admin.example.mk/"));
    expect(auth.signOut).toHaveBeenCalledWith({ scope: "local" });
    expect(setAdminFirstPassword).toHaveBeenCalledWith({ password: "моја-нова-лозинка" });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(resetPassword).not.toHaveBeenCalled();
  });

  it("otherwise saves on the server, never straight from the browser", async () => {
    auth.getUser.mockResolvedValue({ data: { user: { app_metadata: {} } } });
    resetPassword.mockResolvedValue({ ok: true, admin: false });
    render(<ResetPasswordPage />);
    await save("моја-нова-лозинка");
    await waitFor(() => expect(locationHref).toBe("/venue"));
    expect(resetPassword).toHaveBeenCalledWith({ password: "моја-нова-лозинка" });
    expect(auth.updateUser).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  // T0.3: the venue's login is shared by its staff.
  it.each([
    ["signed in with the password", fromPassword()],
    ["signed out", { data: null }],
  ])("shows no form to someone %s", async (_who, claims) => {
    auth.getUser.mockResolvedValue({ data: { user: claims.data ? { app_metadata: {} } : null } });
    auth.getClaims.mockResolvedValue(claims);
    render(<ResetPasswordPage />);
    expect(await screen.findByRole("alert")).toHaveTextContent("само преку линкот од е-пошта");
    expect(screen.queryByLabelText("Нова лозинка")).toBeNull();
  });

  // T0.4: finished on the admin's own host, the session stays for the panel.
  it("sends an admin on the admin host to the panel without signing out", async () => {
    openAt("admin.example.mk");
    auth.getUser.mockResolvedValue({ data: { user: { app_metadata: { role: "platform_admin" } } } });
    resetPassword.mockResolvedValue({ ok: true, admin: true });
    render(<ResetPasswordPage />);
    await save("моја-нова-лозинка");
    await waitFor(() => expect(locationHref).toBe("/admin"));
    expect(auth.signOut).not.toHaveBeenCalled();
  });

  it("asks an account with an authenticator app for its code first", async () => {
    auth.getUser.mockResolvedValue({ data: { user: { app_metadata: { role: "platform_admin" } } } });
    auth.mfa.getAuthenticatorAssuranceLevel.mockResolvedValue({ data: { currentLevel: "aal1", nextLevel: "aal2" } });
    auth.mfa.listFactors.mockResolvedValue({ data: { totp: [{ id: "f1" }] } });
    auth.mfa.challengeAndVerify.mockResolvedValueOnce({ error: { code: "mfa_verification_failed" } }).mockResolvedValue({ error: null });
    resetPassword.mockResolvedValue({ ok: true, admin: true });
    render(<ResetPasswordPage />);
    fireEvent.change(await screen.findByLabelText("Код од апликацијата за автентикација"), { target: { value: "123 456" } });
    await save("моја-нова-лозинка");
    expect(await screen.findByText(/Погрешен код/)).toBeInTheDocument();
    expect(resetPassword).not.toHaveBeenCalled();
    fireEvent.click(await screen.findByRole("button", { name: "Зачувај лозинка" }));
    await waitFor(() => expect(locationHref).toBe("https://admin.example.mk/"));
    expect(auth.mfa.challengeAndVerify).toHaveBeenCalledWith({ factorId: "f1", code: "123456" });
  });
});
