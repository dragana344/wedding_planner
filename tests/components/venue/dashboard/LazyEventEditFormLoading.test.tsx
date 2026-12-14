import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, cleanup, fireEvent } from "@testing-library/react";

// The form is a separate chunk: while it is on its way the open modal says so,
// and a preload that fails in the background must not surface anywhere.
const FORM = "@/components/venue/dashboard/EventEditForm";
const loadLazy = () => import("@/components/venue/dashboard/lazyEventEditForm");

beforeEach(() => vi.resetModules());
afterEach(() => {
  cleanup();
  vi.doUnmock(FORM);
  vi.doUnmock("next/dynamic");
  vi.doUnmock("@/lib/report-error");
  vi.unstubAllGlobals();
});

describe("event form while its chunk loads", () => {
  it("shows the loading line, then the form", async () => {
    vi.doMock(FORM, () => ({ EventEditForm: () => <div>form is here</div> }));
    const Form = (await loadLazy()).LazyEventEditForm as unknown as React.ComponentType;
    render(<Form />);
    expect(screen.getByRole("status").textContent).toBe("Се вчитува...");
    expect(await screen.findByText("form is here")).toBeTruthy();
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("a failed preload leaves no unhandled rejection", async () => {
    let asked = 0;
    vi.doMock(FORM, () => {
      asked++;
      throw new Error("chunk failed");
    });
    const unhandled = vi.fn();
    process.on("unhandledRejection", unhandled);
    try {
      (await loadLazy()).preloadEventEditForm();
      await vi.waitFor(() => expect(asked).toBe(1));
      await new Promise((r) => setTimeout(r, 50));
      expect(unhandled).not.toHaveBeenCalled();
    } finally {
      process.off("unhandledRejection", unhandled);
    }
  });

  it("a chunk that does not load leaves the page as it is and says so in the modal", async () => {
    // The App Router's own next/dynamic: outside the app's build the plain import is the Pages Router one.
    vi.doMock("next/dynamic", async () => {
      const real = (await vi.importActual("next/dist/shared/lib/app-dynamic")) as { default: { default?: unknown } };
      return { default: real.default.default ?? real.default };
    });
    vi.doMock(FORM, () => {
      throw new Error("chunk failed");
    });
    const reportClientError = vi.fn();
    vi.doMock("@/lib/report-error", () => ({ reportClientError }));
    const reload = vi.fn();
    vi.stubGlobal("location", { ...window.location, reload });

    const Form = (await loadLazy()).LazyEventEditForm as unknown as React.ComponentType<{ event: { couple_names: string }; onClose: () => void }>;
    const onClose = vi.fn();
    render(
      <>
        <p>the list</p>
        <Form event={{ couple_names: "Ана и Петар" }} onClose={onClose} />
      </>,
    );
    expect((await screen.findByRole("alert")).textContent).toBe("Формата не се вчита. Освежете ја страницата и обидете се повторно.");
    expect(screen.getByText("the list")).toBeTruthy();
    expect(screen.getByRole("heading").textContent).toBe("Ана и Петар");
    expect(reportClientError).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole("button", { name: "Освежи" }));
    expect(reload).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "Затвори" }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
