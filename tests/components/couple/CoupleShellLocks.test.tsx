import { afterEach, describe, it, expect, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import type { FeatureKey } from "@/lib/entitlements/features";

const at = vi.hoisted(() => ({ path: "/couple/budget" }));
vi.mock("next/navigation", () => ({ usePathname: () => at.path, useRouter: () => ({ push: vi.fn() }) }));

import { CoupleShell } from "@/components/couple/shell/CoupleShell";
import { useCanDelete, useReadOnly } from "@/components/shared/ReadOnlyContext";

const Probe = () => (
  <>
    <p>{useReadOnly() ? "само за читање" : "се менува"}</p>
    <p>{useCanDelete() ? "се брише" : "не се брише"}</p>
  </>
);

// The sidebar; phones also get a bottom bar repeating a few of its links.
const mainNav = () => within(screen.getByRole("navigation", { name: "Главна навигација" }));

afterEach(() => {
  at.path = "/couple/budget";
  window.location.hash = "";
});

describe("couple lock UI (spec §4.4)", () => {
  it("marks locked nav items and shows the banner on a locked page", () => {
    render(
      <CoupleShell coupleNames="Ана и Марко" eventDate="2028-06-01" rooms={[]} lockedFeatures={["budget"]}>
        <p>content</p>
      </CoupleShell>,
    );
    expect(mainNav().getByRole("link", { name: /Буџет/ })).toHaveAttribute("data-locked", "true");
    expect(screen.getByText(/Оваа функција не е вклучена во вашиот пакет/)).toBeInTheDocument();
    // Group A task 2: a downgrade never hides data - the page stays readable,
    // not blurred, inert or hidden from assistive tech.
    const content = screen.getByText("content");
    expect(content.closest("[aria-hidden]")).toBeNull();
    expect(content.closest("[inert]")).toBeNull();
    expect(document.querySelector(".locked-blur")).toBeNull();
    expect(screen.getByRole("status").textContent).toMatch(/гледате и преземате/);
  });

  it("gives a locked nav item an accessible name a screen reader announces as locked", () => {
    render(
      <CoupleShell coupleNames="Ана и Марко" eventDate="2028-06-01" rooms={[]} lockedFeatures={["budget"]}>
        <p>content</p>
      </CoupleShell>,
    );
    // The lock icon is decorative; the accessible name must still say
    // "locked" via a visually-hidden suffix (review ruling).
    const link = mainNav().getByRole("link", { name: /Буџет.*заклучено/ });
    expect(link).toHaveAttribute("data-locked", "true");
    expect(link.querySelector('use[href="#ic-lock"]')).not.toBeNull();
    expect(link.textContent).not.toContain("🔒");
  });

  it("makes a locked section read-only: nothing is offered that the server would refuse", () => {
    const shell = (lockedFeatures: FeatureKey[]) => (
      <CoupleShell coupleNames="Ана и Марко" eventDate="2028-06-01" rooms={[]} lockedFeatures={lockedFeatures}>
        <Probe />
      </CoupleShell>
    );
    const { rerender } = render(shell(["budget"]));
    expect(screen.getByText("само за читање")).toBeInTheDocument();
    expect(within(screen.getByRole("status")).getByRole("link", { name: "Види пакети" })).toHaveClass("btn");
    // Another section's lock does not touch this page.
    rerender(shell(["notes"]));
    expect(screen.getByText("се менува")).toBeInTheDocument();
  });

  it("keeps deleting in a locked section, as the server does, until the event is over or the venue is read-only", () => {
    const shell = (access: { phase: "active" | "memories"; venueReadOnly: boolean }) => (
      <CoupleShell
        coupleNames="Ана и Марко"
        eventDate="2028-06-01"
        rooms={[]}
        lockedFeatures={["budget"]}
        access={{ end: "2028-06-08", cancelled: false, isWedding: true, ...access }}
      >
        <Probe />
      </CoupleShell>
    );
    const { rerender } = render(shell({ phase: "active", venueReadOnly: false }));
    expect(screen.getByText("само за читање")).toBeInTheDocument();
    expect(screen.getByText("се брише")).toBeInTheDocument();
    for (const access of [{ phase: "memories", venueReadOnly: false }, { phase: "active", venueReadOnly: true }] as const) {
      rerender(shell(access));
      expect(screen.getByText("само за читање")).toBeInTheDocument();
      expect(screen.getByText("не се брише")).toBeInTheDocument();
    }
  });

  it("says why at a locked step on a shared page, and leaves the rest of that page alone", async () => {
    at.path = "/couple/guests";
    window.location.hash = "#reminder";
    const shell = (
      <CoupleShell coupleNames="Ана и Марко" eventDate="2028-06-01" rooms={[]} lockedFeatures={["reminders"]}>
        <Probe />
      </CoupleShell>
    );
    const { unmount } = render(shell);
    expect(await screen.findByRole("status")).toHaveTextContent(/^Потсетникот не е вклучен во вашиот пакет\. За надградба контактирајте го вашиот локал\./);
    expect(screen.getByText("се менува")).toBeInTheDocument();
    unmount();
    // The guest list itself is not locked.
    window.location.hash = "";
    render(shell);
    expect(screen.queryByRole("status")).toBeNull();
    expect(screen.getByText("се менува")).toBeInTheDocument();
  });

  it("shows no banner when nothing is locked", () => {
    render(<CoupleShell coupleNames="Ана и Марко" eventDate="2028-06-01" rooms={[]} lockedFeatures={[]}><p>content</p></CoupleShell>);
    expect(screen.queryByText(/не е вклучена/)).toBeNull();
  });

  it("groups the sidebar into the numbered steps and ДРУГО, with Поддршка as a card under the nav", () => {
    render(<CoupleShell coupleNames="Ана и Марко" eventDate="2028-06-01" rooms={[]} lockedFeatures={[]}><p>content</p></CoupleShell>);
    const labels = screen.getAllByText(/^(Чекори за организација|Друго)$/).map((el) => el.textContent);
    expect(labels).toEqual(["Чекори за организација", "Друго"]); // exactly one of each, in this order
    // The step number is decorative: the link's name stays the label.
    expect(mainNav().getByRole("link", { name: "Агенда" })).toBeInTheDocument();
    // Поддршка is the sidebar's card, and a row of the small screens' menu (app/panel-top.css shows one of the two).
    expect(mainNav().getByRole("link", { name: "Поддршка" })).toHaveClass("nav-support");
    expect(screen.getAllByRole("link", { name: /Поддршка/ }).map((a) => a.getAttribute("href"))).toEqual(["/couple/support", "/couple/support"]);
  });
});
