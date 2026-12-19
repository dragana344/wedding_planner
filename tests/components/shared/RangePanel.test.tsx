import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { RangePanel } from "@/components/shared/RangePanel";

const mockReplace = vi.fn();
const mockPush = vi.fn();
vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: mockReplace, push: mockPush }),
  usePathname: () => "/admin",
  useSearchParams: () => new URLSearchParams(),
}));

beforeEach(() => {
  mockReplace.mockReset();
  mockPush.mockReset();
});

describe("RangePanel", () => {
  it("stays closed until the arrow is clicked, when no range is active", () => {
    render(
      <RangePanel title="Регистрации по период" fromName="signupsFrom" toName="signupsTo" isOpen={false} resetHref="/admin" resetLabel="Избери друг период">
        <p>резултати</p>
      </RangePanel>
    );
    expect(screen.queryByText("резултати")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Избери период/ }));
    expect(screen.getByText("резултати")).toBeInTheDocument();
    expect(screen.getByLabelText("Од датум")).toBeRequired();
    // "До датум" is deliberately optional — the server defaults a blank
    // one to today, so picking just a start date alone still searches.
    expect(screen.getByLabelText(/До датум/)).not.toBeRequired();
  });

  it("opens pre-filled and shows the reset link when a range is already active", () => {
    render(
      <RangePanel
        title="Регистрации по период"
        fromName="signupsFrom"
        toName="signupsTo"
        defaultFrom="2028-01-01"
        defaultTo="2028-01-31"
        isOpen={true}
        resetHref="/admin"
        resetLabel="Избери друг период"
      >
        <p>резултати за период</p>
      </RangePanel>
    );
    expect(screen.getByText("резултати за период")).toBeInTheDocument();
    expect(screen.getByLabelText("Од датум")).toHaveValue("2028-01-01");
    expect(screen.getByLabelText(/До датум/)).toHaveValue("2028-01-31");
    expect(screen.getByRole("link", { name: "Избери друг период" })).toHaveAttribute("href", "/admin");
  });

  it("closes again when the modal's close button is clicked", () => {
    render(
      <RangePanel title="Регистрации по период" fromName="signupsFrom" toName="signupsTo" isOpen={true} resetHref="/admin" resetLabel="Избери друг период">
        <p>резултати</p>
      </RangePanel>
    );
    expect(screen.getByText("резултати")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Затвори" }));
    expect(screen.queryByText("резултати")).not.toBeInTheDocument();
  });

  // T1.1: a full page load would sign the manager out and drop the other filters.
  it("goes to the chosen range without a page load, keeping the other filters", () => {
    window.history.replaceState(null, "", "/venue/notifications?color=green&manager=%D0%90%D0%BD%D0%B0&notifTo=2028-02-01");
    render(
      <RangePanel title="Известувања по период" fromName="notifFrom" toName="notifTo" defaultTo="" isOpen={true} resetHref="/venue/notifications" resetLabel="Избери друг период">
        <p>резултати</p>
      </RangePanel>
    );
    fireEvent.change(screen.getByLabelText("Од датум"), { target: { value: "2028-01-01" } });
    fireEvent.submit(screen.getByRole("form", { name: /Период за/ }));
    expect(mockPush).toHaveBeenCalledTimes(1);
    const url = new URL(mockPush.mock.calls[0][0], "http://x");
    expect(url.pathname).toBe("/venue/notifications");
    expect(Object.fromEntries(url.searchParams)).toEqual({ color: "green", manager: "Ана", notifFrom: "2028-01-01" });
    window.history.replaceState(null, "", "/");
  });
});
