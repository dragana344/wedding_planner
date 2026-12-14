import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";

// The form is a separate chunk: while it is on its way the open modal says so,
// and a preload that fails in the background must not surface anywhere.
const FORM = "@/components/venue/dashboard/EventEditForm";
const loadLazy = () => import("@/components/venue/dashboard/lazyEventEditForm");

beforeEach(() => vi.resetModules());
afterEach(() => {
  cleanup();
  vi.doUnmock(FORM);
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
});
