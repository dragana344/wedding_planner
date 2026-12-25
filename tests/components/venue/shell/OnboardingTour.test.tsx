import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { OnboardingTour } from "@/components/venue/shell/OnboardingTour";

const mockReplace = vi.fn();
const mockPush = vi.fn();
let mockSearchParams = new URLSearchParams();

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: mockReplace, push: mockPush }),
  usePathname: () => "/venue",
  useSearchParams: () => mockSearchParams,
}));

// A stand-in for the real nav links OnboardingTour looks for via
// document.querySelector - present so the component has something to
// measure, matching how it will actually find PanelShell's real nav links.
function renderWithTargets() {
  return render(
    <div>
      <button data-tour="/venue/events">Настани</button>
      <button data-tour="/venue/tables">Распоред на маси</button>
      <button data-tour="/venue/menus">Мени / Пакети</button>
      <OnboardingTour />
    </div>
  );
}

beforeEach(() => {
  mockReplace.mockReset();
  mockPush.mockReset();
  mockSearchParams = new URLSearchParams();
});

describe("OnboardingTour", () => {
  it("renders nothing when the tour query param is absent", () => {
    renderWithTargets();
    expect(screen.queryByText(/следно/i)).not.toBeInTheDocument();
    expect(mockReplace).not.toHaveBeenCalled();
  });

  it("starts on step 1 when ?tour=1 is present, and strips the param from the URL", () => {
    mockSearchParams = new URLSearchParams("tour=1");
    renderWithTargets();

    expect(screen.getByText(/простории и типови маси/i)).toBeInTheDocument();
    expect(mockReplace).toHaveBeenCalledWith("/venue");
  });

  it("goes hall, menu, event (an event needs the other two), then Заврши ends it", () => {
    mockSearchParams = new URLSearchParams("tour=1");
    renderWithTargets();

    expect(screen.getByText(/простории и типови маси/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /следно/i }));

    expect(screen.getByText(/менијата и пакетите/i)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^\+/ })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /следно/i }));

    expect(screen.getByText(/креирате нов настан/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /заврши/i }));
    expect(screen.queryByText(/креирате нов настан/i)).not.toBeInTheDocument();
  });

  it("ends immediately when Прескокни is clicked on any step", () => {
    mockSearchParams = new URLSearchParams("tour=1");
    renderWithTargets();

    fireEvent.click(screen.getByRole("button", { name: /прескокни/i }));
    expect(screen.queryByText(/простории и типови маси/i)).not.toBeInTheDocument();
  });

  it("the hall step offers a working '+ Додади просторија' shortcut that ends the tour", () => {
    mockSearchParams = new URLSearchParams("tour=1");
    renderWithTargets();

    fireEvent.click(screen.getByRole("button", { name: /\+ Додади просторија/i }));
    expect(mockPush).toHaveBeenCalledWith("/venue/tables?addRoom=1");
    expect(screen.queryByText(/простории и типови маси/i)).not.toBeInTheDocument();
  });

  it("the event step offers a working '+ Креирај настан' shortcut", () => {
    mockSearchParams = new URLSearchParams("tour=1");
    renderWithTargets();
    fireEvent.click(screen.getByRole("button", { name: /следно/i }));
    fireEvent.click(screen.getByRole("button", { name: /следно/i }));

    fireEvent.click(screen.getByRole("button", { name: /\+ Креирај настан/i }));
    expect(mockPush).toHaveBeenCalledWith("/venue/events/new");
    expect(screen.queryByText(/креирате нов настан/i)).not.toBeInTheDocument();
  });

  describe("what it points at", () => {
    const rectOf = (top: number, left: number) => ({ top, left, bottom: top + 40, right: left + 60, width: 60, height: 40, x: left, y: top, toJSON: () => ({}) }) as DOMRect;
    function renderPhone(menuButton: boolean) {
      return render(
        <div>
          {["/venue/tables", "/venue/menus", "/venue/events"].map((href) => (
            <button key={href} data-tour={href} ref={(el) => { if (el) el.getBoundingClientRect = () => rectOf(window.innerHeight + 100, 0); }}>
              {href}
            </button>
          ))}
          {menuButton ? <button className="top-menu" ref={(el) => { if (el) el.getBoundingClientRect = () => rectOf(4, 20); }}>Мени</button> : null}
          <OnboardingTour />
        </div>,
      );
    }

    it("on a phone a link that is only in the closed menu is not pointed at: the card stands in the middle", () => {
      mockSearchParams = new URLSearchParams("tour=1");
      const { container } = renderPhone(false);
      expect(container.querySelector(".tour-spotlight")).toBeNull();
      expect(container.querySelector(".tour-layer")).toHaveClass("is-center");
      expect(screen.getByRole("button", { name: /прескокни/i })).toBeInTheDocument();
    });

    it("on a phone the menu button is lit, with the card under it", () => {
      mockSearchParams = new URLSearchParams("tour=1");
      const { container } = renderPhone(true);
      fireEvent.click(screen.getByRole("button", { name: /следно/i }));
      fireEvent.click(screen.getByRole("button", { name: /следно/i }));
      expect(container.querySelector<HTMLElement>(".tour-spotlight")!.style.left).toBe("20px");
      expect(container.querySelector<HTMLElement>(".tour-bubble")!.style.top).toBe("56px");
    });

    it("on a computer with the side menu hidden the button that brings it back is lit", () => {
      mockSearchParams = new URLSearchParams("tour=1");
      const { container } = render(
        <div className="menu-off">
          <button className="side-toggle" ref={(el) => { if (el) el.getBoundingClientRect = () => rectOf(17, 30); }}>Мени</button>
          <OnboardingTour />
        </div>,
      );
      expect(container.querySelector<HTMLElement>(".tour-spotlight")!.style.left).toBe("30px");
    });
  });
});
