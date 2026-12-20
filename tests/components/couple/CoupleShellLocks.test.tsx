import { describe, it, expect, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";

vi.mock("next/navigation", () => ({ usePathname: () => "/couple/budget", useRouter: () => ({ push: vi.fn() }) }));

import { CoupleShell } from "@/components/couple/shell/CoupleShell";

// The sidebar; phones also get a bottom bar repeating a few of its links.
const mainNav = () => within(screen.getByRole("navigation", { name: "Главна навигација" }));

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
    // The 🔒 marker is aria-hidden (decorative); the accessible name must
    // still say "locked" via a visually-hidden suffix (review ruling).
    expect(mainNav().getByRole("link", { name: /Буџет.*заклучено/ })).toHaveAttribute("data-locked", "true");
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
