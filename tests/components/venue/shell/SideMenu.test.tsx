import { afterEach, describe, it, expect, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { PanelShell } from "@/components/venue/shell/PanelShell";
import { CoupleShell } from "@/components/couple/shell/CoupleShell";

// The side menu on a computer is either there, with every link named, or gone
// whole. It used to shrink to a strip of numbers and icons without names.

let pathname = "/venue";
vi.mock("next/navigation", () => ({
  usePathname: () => pathname,
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));

const couple = (dots?: { guests?: boolean }) => (
  <CoupleShell coupleNames="Ана и Марко" eventDate="2027-06-01" rooms={[{ id: "r1", name: "Сала" }]} dots={dots}>
    x
  </CoupleShell>
);

describe.each([
  { name: "venue", path: "/venue", ui: () => <PanelShell venueName="Сала">x</PanelShell> },
  { name: "couple", path: "/couple", ui: () => couple() },
])("$name side menu on a computer", ({ path, ui }) => {
  const root = () => document.querySelector(".vp.app")!;

  it("goes whole and comes back from the same button, which then says what it is", async () => {
    pathname = path;
    render(ui());
    const button = screen.getByRole("button", { name: "Сокриј мени" });
    expect(button).toHaveAttribute("aria-controls", "panel-nav");
    expect(button).toHaveAttribute("aria-expanded", "true");
    expect(root()).not.toHaveClass("menu-off");

    await userEvent.click(button);
    expect(root()).toHaveClass("menu-off");
    expect(button).toHaveAttribute("aria-expanded", "false");
    expect(button).toHaveTextContent("Мени");
    expect(button).toHaveFocus();

    await userEvent.click(button);
    expect(root()).not.toHaveClass("menu-off");
    expect(button).toHaveAccessibleName("Сокриј мени");
  });
});

describe("couple side menu", () => {
  it("ends with Поддршка and the privacy policy, outside the list that scrolls", () => {
    pathname = "/couple";
    render(couple());
    const foot = document.querySelector<HTMLElement>("#panel-nav > .side-foot")!;
    expect(within(foot).getByRole("link", { name: "Поддршка" })).toHaveAttribute("href", "/couple/support");
    expect(within(foot).getByRole("link", { name: "Политика за приватност" })).toHaveAttribute("href", "/privacy");
  });

  it("shows on the button that something new waits in the hidden menu", async () => {
    pathname = "/couple";
    render(couple({ guests: true }));
    const button = screen.getByRole("button", { name: "Сокриј мени" });
    expect(button.querySelector(".top-dot")).toBeNull();
    await userEvent.click(button);
    expect(button.querySelector(".top-dot")).not.toBeNull();
    expect(button).toHaveAccessibleName(/има ново/);
  });
});

describe("venue top bar", () => {
  afterEach(() => vi.useRealTimers());

  it("writes today like every other date in the panel", () => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date(2027, 0, 5, 9, 5) });
    pathname = "/venue";
    render(<PanelShell venueName="Сала">x</PanelShell>);
    const clock = screen.getByText("Денес е").parentElement!;
    expect(clock).toHaveTextContent("Денес е5 јануари 2027Вторник");
    expect(screen.getByText("09:05")).toBeInTheDocument();
  });
});
