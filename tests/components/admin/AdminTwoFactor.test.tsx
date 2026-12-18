import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";

const { mfa } = vi.hoisted(() => ({
  mfa: { listFactors: vi.fn(), unenroll: vi.fn(async () => ({ error: null })), enroll: vi.fn(), challengeAndVerify: vi.fn() },
}));
vi.mock("@/lib/supabase/client", () => ({ createBrowserSupabaseClient: () => ({ auth: { mfa, signOut: vi.fn() } }) }));

import { AdminTwoFactor } from "@/components/admin/AdminTwoFactor";

let locationHref = "";
beforeEach(() => {
  vi.clearAllMocks();
  locationHref = "";
  Object.defineProperty(window, "location", {
    configurable: true,
    value: {
      get href() {
        return locationHref;
      },
      set href(value: string) {
        locationHref = value;
      },
    },
  });
});

async function submit(code: string) {
  await waitFor(() => expect(screen.getByRole("button", { name: "Потврди" })).toBeEnabled());
  fireEvent.change(screen.getByLabelText("Код"), { target: { value: code } });
  fireEvent.click(screen.getByRole("button", { name: "Потврди" }));
}

describe("AdminTwoFactor", () => {
  it("sets up the app on the first sign-in, replacing a set-up that was never finished", async () => {
    mfa.listFactors.mockResolvedValue({ data: { all: [{ id: "old", status: "unverified" }], totp: [] }, error: null });
    mfa.enroll.mockResolvedValue({ data: { id: "new", totp: { qr_code: "data:image/svg+xml;utf-8,<svg/>", secret: "ABCDEF" } }, error: null });
    mfa.challengeAndVerify.mockResolvedValue({ error: null });
    render(<AdminTwoFactor enrolled={false} />);
    expect(await screen.findByAltText("QR-код за апликацијата за автентикација")).toBeInTheDocument();
    expect(screen.getByText("ABCDEF")).toBeInTheDocument();
    expect(mfa.unenroll).toHaveBeenCalledWith({ factorId: "old" });
    await submit("123 456");
    await waitFor(() => expect(locationHref).toBe("/admin"));
    expect(mfa.challengeAndVerify).toHaveBeenCalledWith({ factorId: "new", code: "123456" });
  });

  it("asks an enrolled admin only for the code, and says when it is wrong", async () => {
    mfa.listFactors.mockResolvedValue({ data: { all: [{ id: "f1", status: "verified" }], totp: [{ id: "f1" }] }, error: null });
    mfa.challengeAndVerify.mockResolvedValue({ error: { code: "mfa_verification_failed" } });
    render(<AdminTwoFactor enrolled />);
    await submit("000000");
    expect(await screen.findByRole("alert")).toHaveTextContent("Погрешен код");
    expect(mfa.enroll).not.toHaveBeenCalled();
    expect(locationHref).toBe("");
  });

  it("says where to turn it on when the Supabase project has TOTP switched off", async () => {
    mfa.listFactors.mockResolvedValue({ data: { all: [], totp: [] }, error: null });
    mfa.enroll.mockResolvedValue({ data: null, error: { code: "mfa_totp_enroll_not_enabled" } });
    render(<AdminTwoFactor enrolled={false} />);
    expect(await screen.findByRole("alert")).toHaveTextContent("Multi-Factor");
  });
});
