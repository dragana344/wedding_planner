import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, within } from "@testing-library/react";

vi.mock("next/navigation", () => ({ usePathname: () => "/couple/guests", useRouter: () => ({ push: vi.fn() }) }));

import { CoupleShell } from "@/components/couple/shell/CoupleShell";

const mainNav = () => within(screen.getByRole("navigation", { name: "Главна навигација" }));
const shell = (locked: string[] = []) =>
  render(
    <CoupleShell coupleNames="Ана и Марко" eventDate="2028-06-01" rooms={[]} lockedFeatures={locked as never}>
      <p>content</p>
    </CoupleShell>,
  );

afterEach(() => {
  window.location.hash = "";
});

// Гости hosts three steps: the list, #invites and #reminder.
describe("sidebar on /couple/guests", () => {
  it("lights Потсетник on #reminder and Гости without a hash", () => {
    window.location.hash = "#reminder";
    const { unmount } = shell();
    expect(mainNav().getByRole("link", { name: /Потсетник/ })).toHaveAttribute("aria-current", "page");
    expect(mainNav().getByRole("link", { name: /Гости и потврди/ })).not.toHaveAttribute("aria-current");
    unmount();

    window.location.hash = "";
    shell();
    expect(mainNav().getByRole("link", { name: /Гости и потврди/ })).toHaveAttribute("aria-current", "page");
  });
});
