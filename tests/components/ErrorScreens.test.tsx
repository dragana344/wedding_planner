import { beforeEach, describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import NotFound from "@/app/not-found";
import ErrorPage from "@/app/error";
import AdminError from "@/app/admin/(panel)/error";
import CoupleError from "@/app/couple/(protected)/error";
import VenueError from "@/app/venue/error";

vi.mock("@/lib/report-error", () => ({ reportClientError: vi.fn() }));

beforeEach(() => vi.clearAllMocks());

describe("error and 404 pages (REL-003)", () => {
  it("renders the app's own 404 with a way home", () => {
    render(<NotFound />);
    expect(screen.getByRole("heading", { name: "Страницата не е пронајдена" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Почетна страница" })).toHaveAttribute("href", "/");
  });

  it("renders the error page, reports the error and lets the user retry", async () => {
    const { reportClientError } = await import("@/lib/report-error");
    const retry = vi.fn();
    const error = Object.assign(new Error("boom"), { digest: "abc123" });
    render(<ErrorPage error={error} retry={retry} />);

    expect(screen.getByRole("heading", { name: "Нешто тргна наопаку" })).toBeInTheDocument();
    expect(screen.getByText("Референца: abc123")).toBeInTheDocument();
    expect(reportClientError).toHaveBeenCalledWith(error);
    await userEvent.click(screen.getByRole("button", { name: "Обиди се повторно" }));
    expect(retry).toHaveBeenCalled();
  });
});

// The panels' own screens sit inside the panel's layout (Next.js keeps a
// segment's layout around its error.tsx), so they must be a part of the page:
// not a full screen of their own that would cover the menu's place.
describe.each([
  ["the venue panel", VenueError, "/venue"],
  ["the couple's panel", CoupleError, "/couple"],
  ["the admin panel", AdminError, "/admin"],
])("a page that fails in %s", (_panel, PanelError, home) => {
  it("says so in the page's place, reports it, and offers another try or the panel's first page", async () => {
    const { reportClientError } = await import("@/lib/report-error");
    const retry = vi.fn();
    const error = Object.assign(new Error("boom"), { digest: "abc123" });
    render(<PanelError error={error} retry={retry} />);

    expect(screen.queryByRole("main")).not.toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent("Страницата не се вчита");
    expect(screen.getByText("Референца: abc123")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Почетна на панелот" })).toHaveAttribute("href", home);
    expect(reportClientError).toHaveBeenCalledExactlyOnceWith(error);
    await userEvent.click(screen.getByRole("button", { name: "Обиди се повторно" }));
    expect(retry).toHaveBeenCalledOnce();
  });
});
