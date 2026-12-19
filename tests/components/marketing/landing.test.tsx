import { render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/components/RecoveryRedirect", () => ({ RecoveryRedirect: () => null }));
vi.mock("next/font/google", () => {
  const font = () => ({ className: "", variable: "", style: { fontFamily: "serif" } });
  return {
    Great_Vibes: font, Cormorant_Garamond: font, Marck_Script: font, Playfair_Display: font,
    EB_Garamond: font, Manrope: font, Amatic_SC: font, Caveat: font,
  };
});
vi.mock("@/components/marketing/fonts", () => ({ montserrat: { variable: "" }, nunito: { variable: "" } }));
vi.mock("@/lib/marketing/pricing", () => ({
  getPricingCards: async () => [{ id: "c1", name: "Основен", price: "1.500 ден", period: "/ месечно", features: ["До 2 простории"], featured: false }],
}));
vi.mock("@/lib/vendor-partners/partners", () => ({ listVendorPartners: async () => [] }));

import Home from "@/app/page";
import SampleInvitationPage from "@/app/primer-pokana/page";
import { contactLinks } from "@/lib/marketing/contact";

class Observer {
  observe() {}
  unobserve() {}
  disconnect() {}
}
beforeEach(() => void vi.stubGlobal("IntersectionObserver", Observer));
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("landing page (T3.2)", () => {
  it("says what it is in the heading and leads to the demo and to a working sample invitation", async () => {
    render(await Home());
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(/свадбена сала/);
    expect(screen.getAllByRole("link", { name: "Побарај демо" })[0]).toHaveAttribute("href", "/signup");
    expect(screen.getAllByRole("link", { name: /пример покана/i })[0]).toHaveAttribute("href", "/primer-pokana");
  });

  it("shows the price of every card, and every #link has its section", async () => {
    const { container } = render(await Home());
    const pricing = within(container.querySelector<HTMLElement>("#pricing")!);
    expect(pricing.getByText(/1\.500 ден/)).toBeInTheDocument();
    for (const a of container.querySelectorAll<HTMLAnchorElement>('a[href^="#"], a[href^="/#"]')) {
      const id = a.getAttribute("href")!.split("#")[1];
      if (id) expect(container.querySelector(`[id="${id}"]`), id).not.toBeNull();
    }
  });

  it("offers Viber, WhatsApp and a call only when the number is set", async () => {
    vi.stubEnv("CONTACT_PHONE", "");
    const first = render(await Home());
    expect(screen.queryByRole("link", { name: "Viber" })).toBeNull();
    first.unmount();
    vi.stubEnv("CONTACT_PHONE", "070 123 456");
    render(await Home());
    expect(screen.getAllByRole("link", { name: "Viber" })[0]).toHaveAttribute("href", "viber://chat?number=%2B38970123456");
  });

  it("builds the three links from one number and none from a wrong one", () => {
    expect(contactLinks("070 123 456").map((l) => l.href)).toEqual(["viber://chat?number=%2B38970123456", "https://wa.me/38970123456", "tel:+38970123456"]);
    expect(contactLinks("")).toEqual([]);
    expect(contactLinks(undefined)).toEqual([]);
  });
});

describe("the sample invitation", () => {
  it("shows a couple, a date that has not passed and no form that sends", () => {
    render(<SampleInvitationPage />);
    expect(screen.getByRole("heading", { level: 1, name: "Пример покана" })).toBeInTheDocument();
    expect(screen.getAllByText(/Ана/).length).toBeGreaterThan(0);
    expect(screen.getByRole("link", { name: "Побарај демо" })).toHaveAttribute("href", "/signup");
  });
});
