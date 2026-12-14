import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";

vi.mock("next/navigation", () => ({ usePathname: () => "/couple/budget", useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));

import { VenueRestrictionBanner } from "@/components/venue/shell/VenueRestrictionBanner";
import { CoupleShell } from "@/components/couple/shell/CoupleShell";
import { AddPanel } from "@/components/shared/AddPanel";

// Group E decision 4: the banners of the warning and read-only levels.

describe("VenueRestrictionBanner", () => {
  it("shows nothing without a level", () => {
    const { container } = render(<VenueRestrictionBanner level="none" reason="x" />);
    expect(container).toBeEmptyDOMElement();
    expect(render(<VenueRestrictionBanner level={undefined} />).container).toBeEmptyDOMElement();
  });

  it("a warning shows the admin's reason, or the default text", () => {
    const { unmount } = render(<VenueRestrictionBanner level="warning" reason="Платете ја фактурата за ноември." />);
    expect(screen.getByRole("alert")).toHaveTextContent("Платете ја фактурата за ноември.");
    unmount();
    render(<VenueRestrictionBanner level="warning" reason={null} />);
    expect(screen.getByRole("alert")).toHaveTextContent("Плаќањето доцни — контактирајте нè.");
    expect(screen.getByRole("link", { name: "Пишете ни" })).toHaveAttribute("href", "/venue/support");
  });

  it("read-only says changes are refused, with the reason under it", () => {
    render(<VenueRestrictionBanner level="read_only" reason="Неплатено од октомври" />);
    expect(screen.getByRole("alert")).toHaveTextContent("Сметката е само за читање — контактирајте нè. Неплатено од октомври");
  });
});

describe("a read-only venue's couple panel", () => {
  it("shows the venue banner and hides the add forms", () => {
    render(
      <CoupleShell
        coupleNames="А & Б"
        eventDate="2027-06-01"
        rooms={[]}
        access={{ phase: "active", end: "2027-12-01", cancelled: false, isWedding: true, venueReadOnly: true }}
      >
        <AddPanel title="Додај ставка">
          <p>форма</p>
        </AddPanel>
      </CoupleShell>,
    );
    expect(screen.getByRole("status")).toHaveTextContent("Локалот е привремено во режим само за читање.");
    expect(screen.queryByText("Додај ставка")).toBeNull();
  });

  it("no banner for an ordinary venue", () => {
    render(
      <CoupleShell coupleNames="А & Б" eventDate="2027-06-01" rooms={[]} access={{ phase: "active", end: "2027-12-01", cancelled: false, isWedding: true }}>
        <AddPanel title="Додај ставка">
          <p>форма</p>
        </AddPanel>
      </CoupleShell>,
    );
    expect(screen.queryByText(/режим само за читање/)).toBeNull();
    expect(screen.getByText("Додај ставка")).toBeInTheDocument();
  });
});
