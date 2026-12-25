import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor, within } from "@testing-library/react";
import type { FeatureKey } from "@/lib/entitlements/features";

// PanelShell renders OnboardingTour (lazily, inside Suspense), which also
// calls useRouter/useSearchParams - mirrors tests/components/venue/shell/OnboardingTour.test.tsx.
vi.mock("next/navigation", () => ({
  usePathname: () => "/venue/reports",
  useRouter: () => ({ replace: vi.fn(), push: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));

import { PanelShell } from "@/components/venue/shell/PanelShell";
import { useCanDelete, useReadOnly } from "@/components/shared/ReadOnlyContext";

const Probe = () => (
  <>
    <p>{useReadOnly() ? "само за читање" : "се менува"}</p>
    <p>{useCanDelete() ? "се брише" : "не се брише"}</p>
  </>
);

// Извештаи is hidden from the sidebar entirely for unelevated staff (new
// behaviour), so the lock-banner test below - about entitlements gating, not
// elevation gating - elevates through the real AccountMenu flow first, same
// as tests/components/venue/shell/AccountMenu.test.tsx: PanelShell owns its
// own ManagerElevationProvider internally, so a pre-seeded outer context
// would just be shadowed by it.
const mockFetch = vi.fn();
beforeEach(() => {
  mockFetch.mockReset();
  sessionStorage.clear(); // a manager sign-in is kept for the tab
  vi.stubGlobal("fetch", mockFetch);
});

async function elevateAsManager() {
  mockFetch.mockResolvedValueOnce({
    ok: true,
    json: async () => ({ token: "tok1", expiresAt: new Date(Date.now() + 10000).toISOString(), managerName: "Марко", isOwner: false }),
  });
  fireEvent.click(screen.getByRole("button", { name: /Diamond Hall/ }));
  fireEvent.click(screen.getByRole("menuitem", { name: /Најави се како менаџер/ }));
  fireEvent.change(screen.getByLabelText("Име"), { target: { value: "Марко" } });
  fireEvent.change(screen.getByLabelText("Лозинка"), { target: { value: "pw-1" } });
  fireEvent.click(screen.getByRole("button", { name: "Најави се" }));
  // The menu closes by itself once the manager is in.
  await waitFor(() => expect(screen.queryByRole("button", { name: "Најави се" })).not.toBeInTheDocument());
  expect(screen.getByRole("link", { name: /Извештаи/ })).toBeInTheDocument();
}

describe("venue lock UI (spec §4.4)", () => {
  it("marks a locked nav item as locked (data-locked and an accessible name) and shows the banner", async () => {
    render(
      <PanelShell venueName="Diamond Hall" lockedFeatures={["reports"]}>
        <p>content</p>
      </PanelShell>,
    );
    await elevateAsManager();
    // The lock icon is decorative; the accessible name must still say
    // "locked" via a visually-hidden suffix (review ruling).
    const link = screen.getByRole("link", { name: /Извештаи.*заклучено/ });
    expect(link).toHaveAttribute("data-locked", "true");
    expect(link.querySelector('use[href="#ic-lock"]')).not.toBeNull();
    expect(link.textContent).not.toContain("🔒");
    expect(within(screen.getByRole("status")).getByRole("link", { name: "Пишете ни" })).toHaveAttribute("href", "/venue/support");
    // Nothing is shown here without the reports, so nothing is said about reading what is there.
    expect(screen.getByRole("status")).toHaveTextContent(/^Извештаите не се вклучени во вашиот пакет\. За надградба контактирајте нè\./);
    // Group A task 2: the page stays readable - not blurred, inert or hidden from assistive tech.
    const content = screen.getByText("content");
    expect(content.closest("[aria-hidden]")).toBeNull();
    expect(content.closest("[inert]")).toBeNull();
    expect(document.querySelector(".locked-blur")).toBeNull();
  });

  it("shows no banner when nothing is locked", async () => {
    render(
      <PanelShell venueName="Diamond Hall" lockedFeatures={[]}>
        <p>content</p>
      </PanelShell>,
    );
    await elevateAsManager();
    expect(screen.queryByText(/не е вклучена/)).toBeNull();
  });

  it("makes a locked section read-only, except for deleting, which the database allows", () => {
    const shell = (lockedFeatures: FeatureKey[], level: "none" | "read_only" = "none") => (
      <PanelShell venueName="Diamond Hall" lockedFeatures={lockedFeatures} restriction={{ level, reason: null }}>
        <Probe />
      </PanelShell>
    );
    const { rerender } = render(shell(["reports"]));
    expect(screen.getByText("само за читање")).toBeInTheDocument();
    expect(screen.getByText("се брише")).toBeInTheDocument();
    rerender(shell(["reservations"]));
    expect(screen.getByText("се менува")).toBeInTheDocument();
    // A read-only venue changes nothing at all.
    rerender(shell(["reports"], "read_only"));
    expect(screen.getByText("само за читање")).toBeInTheDocument();
    expect(screen.getByText("не се брише")).toBeInTheDocument();
  });

  it("offers a new event, not a new reservation, when reservations are not in the package", () => {
    const { rerender } = render(
      <PanelShell venueName="Diamond Hall" lockedFeatures={[]}>
        <p>content</p>
      </PanelShell>,
    );
    expect(screen.getAllByRole("link", { name: "Нова резервација" }).map((a) => a.getAttribute("href"))).toEqual(["/venue/reservations", "/venue/reservations"]);
    rerender(
      <PanelShell venueName="Diamond Hall" lockedFeatures={["reservations"]}>
        <p>content</p>
      </PanelShell>,
    );
    expect(screen.queryByRole("link", { name: "Нова резервација" })).toBeNull();
    expect(screen.getAllByRole("link", { name: "Нов настан" }).map((a) => a.getAttribute("href"))).toEqual(["/venue/events/new", "/venue/events/new"]);
  });

  it("hides Извештаи from the nav entirely when not elevated as a manager", () => {
    render(
      <PanelShell venueName="Diamond Hall" lockedFeatures={[]}>
        <p>content</p>
      </PanelShell>,
    );
    expect(screen.queryByRole("link", { name: /Извештаи/ })).not.toBeInTheDocument();
  });

  it("hides Поставки from the nav for a non-owner manager", async () => {
    render(
      <PanelShell venueName="Diamond Hall" lockedFeatures={[]}>
        <p>content</p>
      </PanelShell>,
    );
    expect(screen.queryByRole("link", { name: /Поставки/ })).not.toBeInTheDocument();
    await elevateAsManager();
    expect(screen.getByRole("link", { name: /Извештаи/ })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /Поставки/ })).not.toBeInTheDocument();
  });
});
